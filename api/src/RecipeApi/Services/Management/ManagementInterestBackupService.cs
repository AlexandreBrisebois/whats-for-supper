using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal sealed class ManagementInterestBackupService(
    RecipeDbContext db,
    IClock clock,
    IScheduleEventPublisher publisher)
{
    private const int StreamBufferSize = 16384;
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);
    private sealed record InterestHeader(int Version, Guid Generation);
    private sealed record InterestSnapshot(int Version, Guid Generation, List<WeeklyHouseholdInterest> Rows);

    public async Task ExportInterestAsync(string path, CancellationToken ct, bool boundaryHeld = false)
    {
        InterestSnapshot snapshot;
        await using (var transaction = boundaryHeld ? null : await VotingBoundary.BeginAsync(db, ct))
        {
            var state = await VotingBoundary.StateAsync(db, ct);
            var rows = await db.WeeklyHouseholdInterests.AsNoTracking().OrderBy(x => x.WeekStartDate).ThenBy(x => x.RecipeId).ToListAsync(ct);
            snapshot = new(1, state.HistoryGeneration, rows);
            await db.SaveChangesAsync(ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
        }

        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            await using (var stream = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None, StreamBufferSize, useAsync: true))
            await using (var writer = new StreamWriter(stream, Utf8NoBom, StreamBufferSize))
            {
                var headerLine = JsonSerializer.Serialize(new InterestHeader(snapshot.Version, snapshot.Generation), ManagementSharedHelpers.CompactCamelCase);
                await writer.WriteLineAsync(headerLine.AsMemory(), ct);
                foreach (var row in snapshot.Rows)
                {
                    ct.ThrowIfCancellationRequested();
                    var line = JsonSerializer.Serialize(row, ManagementSharedHelpers.CompactCamelCase);
                    await writer.WriteLineAsync(line.AsMemory(), ct);
                }
                await writer.FlushAsync(ct);
            }
            File.Move(temporary, path, true);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }

    public async Task RestoreInterestAsync(string path, bool absentMeansEmpty, CancellationToken ct)
    {
        var snapshot = await ReadInterestAsync(path, absentMeansEmpty, ct);
        if (snapshot is null)
        {
            if (publisher is not null) await publisher.PublishAllSuggestionsInvalidatedAsync();
            return;
        }
        await using var transaction = await VotingBoundary.BeginAsync(db, ct);
        await ReplaceInterestAsync(snapshot, ct);
        await new RecipeSearchFilterMaterializer(db, clock).MaterializeAsync(ct);
        if (transaction is not null) await transaction.CommitAsync(ct);
        if (publisher is not null) await publisher.PublishAllSuggestionsInvalidatedAsync();
    }

    private static async Task<InterestSnapshot?> ReadInterestAsync(string path, bool absentMeansEmpty, CancellationToken ct)
    {
        if (!File.Exists(path)) return absentMeansEmpty ? new(1, Guid.NewGuid(), []) : null;

        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, StreamBufferSize, useAsync: true);
        using var reader = new StreamReader(stream, Utf8NoBom, detectEncodingFromByteOrderMarks: true, StreamBufferSize);

        var headerLine = await reader.ReadLineAsync(ct);
        if (string.IsNullOrWhiteSpace(headerLine))
            throw new InvalidDataException("Aggregate history artifact is empty or invalid.");

        var header = JsonSerializer.Deserialize<InterestHeader>(headerLine, JsonDefaults.CamelCase)
            ?? throw new InvalidDataException("Aggregate history artifact header is invalid.");
        if (header.Version != 1)
            throw new InvalidDataException("Unsupported aggregate history artifact version; history was not replaced.");

        var rows = new List<WeeklyHouseholdInterest>();
        var seen = new HashSet<(DateOnly, Guid)>();
        string? line;
        while ((line = await reader.ReadLineAsync(ct)) is not null)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            var row = JsonSerializer.Deserialize<WeeklyHouseholdInterest>(line, JsonDefaults.CamelCase)
                ?? throw new InvalidDataException("Aggregate history artifact contains an invalid row.");
            if (row.PositiveCount <= 0 || row.WeekStartDate.DayOfWeek != DayOfWeek.Monday || row.RecipeId == Guid.Empty
                || !seen.Add((row.WeekStartDate, row.RecipeId)))
                throw new InvalidDataException("Unsupported or malformed aggregate history artifact; history was not replaced.");
            rows.Add(row);
        }

        return new InterestSnapshot(header.Version, header.Generation, rows);
    }

    private async Task ReplaceInterestAsync(InterestSnapshot snapshot, CancellationToken ct)
    {
        var ids = snapshot.Rows.Select(x => x.RecipeId).Distinct().ToArray();
        if (await db.Recipes.IgnoreQueryFilters().CountAsync(x => ids.Contains(x.Id), ct) != ids.Length)
            throw new InvalidDataException("Aggregate history references recipes missing after restore; history was not replaced.");
        db.WeeklyHouseholdInterests.RemoveRange(db.WeeklyHouseholdInterests);
        await db.SaveChangesAsync(ct);
        db.WeeklyHouseholdInterests.AddRange(snapshot.Rows);
        var state = await VotingBoundary.StateAsync(db, ct);
        state.RoundId = Guid.NewGuid();
        state.HistoryGeneration = Guid.NewGuid();
        state.RequiresRoundIdentity = true;
        var plans = await db.WeeklyPlans.ToListAsync(ct);
        var active = plans.Where(x => x.Status == WeeklyPlanStatus.VotingOpen).ToList();
        state.WeekStartDate = active.Count == 1 ? active[0].WeekStartDate : null;
        foreach (var plan in plans)
        {
            plan.LastClosedRoundId = null;
            plan.VotingRoundId = active.Count == 1 && plan == active[0] ? state.RoundId : null;
            plan.RequiresRoundIdentity = true;
        }
        await db.SaveChangesAsync(ct);
    }
}
