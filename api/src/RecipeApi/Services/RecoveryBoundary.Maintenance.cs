using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace RecipeApi.Services;

public sealed partial class RecoveryBoundary
{
    private static readonly AsyncLocal<MaintenanceCapability?> Operator = new();
    private sealed class MaintenanceCapability(string root, string database, string markerSha256, Guid operationId, string candidate, NpgsqlConnection connection)
    {
        public Guid OperationId { get; } = operationId;
        public string Candidate { get; } = candidate;
        public string Root { get; } = root;
        public string Database { get; } = database;
        public string MarkerSha256 { get; } = markerSha256;
        public volatile bool Active = true;
        public readonly object SessionGate = new();
        public NpgsqlConnection Connection { get; } = connection;
    }

    // Operator invocation only. This method has no HTTP route or configuration bypass.
    // Hold only the operator mutex across the callback: existing owners acquire their
    // own Snapshot/Write/Publish leases in the normal order.
    public async Task<T> RunMaintenanceAsync<T>(Guid operationId, string candidate, string expectedMarkerSha256,
        Func<CancellationToken, Task<T>> action, CancellationToken ct = default)
    {
        if (!db.Database.IsNpgsql() || Operator.Value is not null || operationId == Guid.Empty
            || !MaintenanceMarkerValidator.IsHex(candidate, 40) || !MaintenanceMarkerValidator.IsHex(expectedMarkerSha256, 64))
            throw new RecoveryBusyException("Maintenance invocation identity is invalid.");
        ArgumentNullException.ThrowIfNull(action);
        await using var connection = new NpgsqlConnection(db.Database.GetConnectionString());
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(configuration.GetValue("Recovery:WaitSeconds", 5), 1, 60)));
        try
        {
            await connection.OpenAsync(timeout.Token);
            await using var command = new NpgsqlCommand("SELECT pg_advisory_lock(244005)", connection);
            await command.ExecuteNonQueryAsync(timeout.Token);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        { throw new RecoveryBusyException("Another maintenance invocation is coordinating this database."); }
        var capability = new MaintenanceCapability(Path.GetFullPath(recipes.BaseRoot),
            db.Database.GetConnectionString()!, expectedMarkerSha256, operationId, candidate, connection);
        MaintenanceMarkerValidator.RequireMarker(capability.Root, capability.MarkerSha256, operationId, candidate);
        Operator.Value = capability;
        try { return await action(ct); }
        finally
        {
            // AsyncLocal copies share this revocable object, including child tasks.
            capability.Active = false;
            Operator.Value = null;
        }
        // Connection disposal releases the operator mutex, including on interruption.
    }

    public void ValidateMaintenanceInvocation(Guid operationId, string candidate, string expectedAssemblySha256)
    {
        if (!OperatorMayWrite() || Operator.Value is not { } capability
            || capability.OperationId != operationId || capability.Candidate != candidate
            || !MaintenanceMarkerValidator.IsHex(expectedAssemblySha256, 64)
            || MaintenanceMarkerValidator.GetAssemblySha256(typeof(RecoveryBoundary).Assembly) != expectedAssemblySha256)
            throw new RecoveryBusyException("Maintenance invocation does not match this operation and executing candidate assembly.");
    }

    private bool OperatorMayWrite()
    {
        if (Operator.Value is not { } capability) return false;
        if (!capability.Active || capability.Root != Path.GetFullPath(recipes.BaseRoot)
            || capability.Database != db.Database.GetConnectionString())
            throw new RecoveryBusyException("Maintenance invocation no longer owns this household.");
        MaintenanceMarkerValidator.RequireMarker(capability.Root, capability.MarkerSha256);
        lock (capability.SessionGate)
        {
            try
            {
                using var probe = new NpgsqlCommand("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory' AND classid=0 AND objid=244005 AND objsubid=1 AND granted)", capability.Connection);
                if (!capability.Active || probe.ExecuteScalar() is not true) throw new InvalidOperationException();
            }
            catch (Exception error) when (error is NpgsqlException or InvalidOperationException or IOException)
            {
                capability.Active = false;
                throw new RecoveryBusyException("Maintenance lost its PostgreSQL operator session and must be read back before retry.");
            }
        }
        return true;
    }
}
