using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Moq;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

// Each case owns one disposable database; durable state is read through a separate connection.
public class RecipeImportReportPersistencePostgresTests : IAsyncLifetime, IDisposable
{
    private readonly string _databaseName = $"wfs_report_persistence_{Guid.NewGuid():N}";
    private readonly SaveFaults _saveFaults = new();
    private readonly ReadFaults _readFaults = new();
    private NpgsqlConnection _admin = null!;
    private RecipeDbContext _db = null!;
    private string _connection = null!;

    public async Task InitializeAsync()
    {
        var connection = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION"))
        {
            Pooling = false
        };
        _admin = new NpgsqlConnection(connection.ConnectionString);
        await _admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(_admin, _databaseName);
        connection.Database = _databaseName;
        _connection = connection.ConnectionString;
        _db = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>()
            .UseNpgsql(_connection).AddInterceptors(_saveFaults, _readFaults).Options);
        await using var schema = new NpgsqlConnection(_connection);
        await schema.OpenAsync();
        await PostgresScript.ExecuteAsync(schema, ReadSchema());
    }

    public async Task DisposeAsync()
    {
        if (_db is not null) await _db.DisposeAsync();
        if (_admin is not null)
        {
            if (_admin.State == System.Data.ConnectionState.Open)
                await PostgresScript.DropDatabaseAsync(_admin, _databaseName);
            await _admin.DisposeAsync();
        }
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (!disposing) return;
        _db?.Dispose();
        _admin?.Dispose();
    }

    [PostgresFact]
    public async Task ManualAndIdenticalSave_PreserveOnePersistedReport()
    {
        var (recipe, member) = await SeedAsync();
        var service = Service();
        foreach (var _ in new[] { 1, 2 })
        {
            var result = await service.SubmitAsync(recipe.Id, member.Id,
                new() { Reasons = ["duplicate"], Note = "private synthetic feedback" });

            Assert.Equal(1, await PersistedCountAsync());
            Assert.False(result.ReimportStarted);
            Assert.False(result.ReimportLaunchFailed);
            _db.ChangeTracker.Clear();
            Assert.Equal("private synthetic feedback", (await _db.RecipeImportReports.AsNoTracking().SingleAsync()).Note);
        }
    }

    [PostgresFact]
    public async Task ConfirmedSaveBeforeReadFailure_PersistsDespiteFailedResponse()
    {
        var (recipe, member) = await SeedAsync();
        _saveFaults.AfterSave = () => _readFaults.FailNextReportRead = true;

        await Assert.ThrowsAsync<InvalidOperationException>(() => Service().SubmitAsync(recipe.Id, member.Id,
            new() { Reasons = ["duplicate"] }));

        Assert.Equal(1, await PersistedCountAsync());
    }

    [PostgresFact]
    public async Task ConfirmedSaveBeforeLaunchFailure_PreservesReportAndFailureResponse()
    {
        var (recipe, member) = await SeedAsync();
        int? persistedCountAtLaunch = null;
        var orchestrator = new Mock<IWorkflowOrchestrator>();
        orchestrator.Setup(x => x.TriggerReportAsync(It.IsAny<Guid>(), recipe.Id, "url-import", It.IsAny<Dictionary<string, string>>()))
            .Returns(async () =>
            {
                persistedCountAtLaunch = await PersistedCountAsync();
                throw new InvalidOperationException("synthetic launch failure");
            });

        var result = await new RecipeImportReportService(new SystemClock(), _db, orchestrator.Object)
            .SubmitAsync(recipe.Id, member.Id, new() { Reasons = ["ingredients"], Note = "private synthetic feedback" });

        Assert.True(result.ReimportLaunchFailed);
        Assert.False(result.ReimportStarted);
        Assert.Null(result.ImportId);
        Assert.Equal(1, await PersistedCountAsync());
        Assert.Equal(1, persistedCountAtLaunch);
        Assert.Empty(await _db.WorkflowInstances.AsNoTracking().ToListAsync());
        Assert.Equal(RecipeImportReportStatus.Reported, (await _db.RecipeImportReports.AsNoTracking().SingleAsync()).Status);
    }

    [PostgresFact]
    public async Task Resolution_RepeatedResolutionIsNoOp()
    {
        var (recipe, member) = await SeedReportAsync();
        var service = Service();

        var result = await service.DeleteAsync(recipe.Id, member.Id);
        var repeated = await service.DeleteAsync(recipe.Id, member.Id);

        Assert.Null(result.Recipe.ImportIssue);
        Assert.Null(repeated.Recipe.ImportIssue);
        Assert.Equal(0, await PersistedCountAsync());
    }

    [PostgresFact]
    public async Task Resolution_ActiveAttemptRejectsWithoutRemovingReport()
    {
        var (recipe, member) = await SeedReportAsync();
        var workflow = new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = "url-import", Status = WorkflowStatus.Processing };
        _db.WorkflowInstances.Add(workflow);
        var report = await _db.RecipeImportReports.SingleAsync();
        report.LastWorkflowInstanceId = workflow.Id;
        report.Status = RecipeImportReportStatus.Reimporting;
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<RecipeImportReportActiveException>(() => Service().DeleteAsync(recipe.Id, member.Id));
        Assert.Equal(1, await PersistedCountAsync());
    }

    [PostgresFact]
    public async Task Resolution_CascadeRecipeDeletionRemovesReport()
    {
        var (recipe, _) = await SeedReportAsync();
        _db.Recipes.Remove(recipe);
        await _db.SaveChangesAsync();
        Assert.Equal(0, await PersistedCountAsync());
    }

    private async Task<(Recipe Recipe, FamilyMember Member)> SeedReportAsync()
    {
        var (recipe, member) = await SeedAsync();
        await new RecipeImportReportService(new SystemClock(), _db).SubmitAsync(recipe.Id, member.Id,
            new() { Reasons = ["duplicate"], Note = "private synthetic feedback" });
        return (recipe, member);
    }

    private RecipeImportReportService Service() =>
        new(new SystemClock(), _db);

    private async Task<(Recipe Recipe, FamilyMember Member)> SeedAsync()
    {
        var member = new FamilyMember { Id = Guid.NewGuid(), Name = "Synthetic member" };
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(), Name = "Synthetic recipe", SourceUrl = "https://example.invalid/private", AddedBy = member.Id
        };
        _db.FamilyMembers.Add(member);
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();
        return (recipe, member);
    }

    private async Task<int> PersistedCountAsync()
    {
        await using var connection = new NpgsqlConnection(_connection);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand("SELECT COUNT(*) FROM recipe_import_reports", connection);
        return Convert.ToInt32(await command.ExecuteScalarAsync());
    }

    private static string ReadSchema()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !Directory.Exists(Path.Combine(root.FullName, "api", "database"))) root = root.Parent;
        return File.ReadAllText(Path.Combine(root?.FullName ?? throw new DirectoryNotFoundException("Repository root missing."),
            "api", "database", "schema.sql"));
    }



    private sealed class SaveFaults : SaveChangesInterceptor
    {
        public Action? AfterSave { get; set; }
        public override ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData eventData, int result,
            CancellationToken cancellationToken = default)
        {
            AfterSave?.Invoke();
            return ValueTask.FromResult(result);
        }
    }

    private sealed class ReadFaults : DbCommandInterceptor
    {
        public bool FailNextReportRead { get; set; }
        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (FailNextReportRead && command.CommandText.Contains("FROM recipe_import_reports", StringComparison.Ordinal))
            {
                FailNextReportRead = false;
                throw new InvalidOperationException("synthetic post-save read failure");
            }
            return ValueTask.FromResult(result);
        }
    }
}
