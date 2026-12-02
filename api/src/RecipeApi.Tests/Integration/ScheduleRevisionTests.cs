using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class ScheduleRevisionTests
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z");

    [Fact]
    public async Task PureScheduleRead_DoesNotBumpRevisionOrInsertWeeklyPlanRows()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock: clock);
        using var client = factory.CreateAuthenticatedClient();

        var firstResponse = await client.GetAsync("/api/schedule?weekOffset=2");
        Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
        using var firstJson = JsonDocument.Parse(await firstResponse.Content.ReadAsStringAsync());
        var firstRevision = firstJson.RootElement.GetProperty("data").GetProperty("revision").GetInt64();

        var secondResponse = await client.GetAsync("/api/schedule?weekOffset=2");
        Assert.Equal(HttpStatusCode.OK, secondResponse.StatusCode);
        using var secondJson = JsonDocument.Parse(await secondResponse.Content.ReadAsStringAsync());
        var secondRevision = secondJson.RootElement.GetProperty("data").GetProperty("revision").GetInt64();

        Assert.Equal(firstRevision, secondRevision);
        Assert.Equal(0L, firstRevision);

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Empty(await db.WeeklyPlans.AsNoTracking().ToListAsync());
    }

    [Fact]
    public async Task ScheduleAndSlotMutations_AdvanceRevisionMonotonically_AndExposeOnScheduleAndSse()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock: clock);
        using var client = factory.CreateAuthenticatedClient();

        var recipeId = Guid.NewGuid();
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new Recipe
            {
                Id = recipeId,
                Name = "Revision Soup",
                Ingredients = "[\"2 carrots\",\"1 onion\"]",
                StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("carrots", "2", null), ("onion", "1", null)], 4),
                IsReady = true,
                Servings = 4,
            });
            await db.SaveChangesAsync();
        }

        // Capture SSE frames emitted during mutations
        var manager = factory.Services.GetRequiredService<SseConnectionManager>();
        var sseContext = new DefaultHttpContext();
        using var sseBody = new MemoryStream();
        sseContext.Response.Body = sseBody;
        var sseConnId = manager.AddConnection(sseContext.Response);
        try
        {
            var revisions = new List<long>();
            async Task<long> ReadRevisionAsync(int offset = 0)
            {
                var resp = await client.GetAsync($"/api/schedule?weekOffset={offset}");
                Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
                using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
                return doc.RootElement.GetProperty("data").GetProperty("revision").GetInt64();
            }

            revisions.Add(await ReadRevisionAsync()); // 0

            // 1. Assign
            var assignResp = await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-05", new
            {
                weekOffset = 0,
                dayIndex = 0,
                recipeId,
            });
            var assignBody = await assignResp.Content.ReadAsStringAsync();
            Assert.True(assignResp.StatusCode == HttpStatusCode.OK, $"Assign failed ({(int)assignResp.StatusCode}): {assignBody}");
            revisions.Add(await ReadRevisionAsync());

            // 2. Swap move
            var moveResp = await client.PostAsJsonAsync("/api/schedule/move?referenceWeekStartDate=2026-10-05", new
            {
                weekOffset = 0,
                fromIndex = 0,
                toIndex = 1,
                recipeId,
                intent = "swap",
            });
            Assert.Equal(HttpStatusCode.OK, moveResp.StatusCode);
            revisions.Add(await ReadRevisionAsync());

            // 3. Validate day (slot_updated)
            var validateResp = await client.PostAsJsonAsync("/api/schedule/day/2026-10-06/validate", new
            {
                status = 2,
                recipeId,
            });
            Assert.Equal(HttpStatusCode.OK, validateResp.StatusCode);
            revisions.Add(await ReadRevisionAsync());

            // 4. Open voting
            var openResp = await client.PostAsync("/api/schedule/voting/open?weekOffset=0&referenceWeekStartDate=2026-10-05", null);
            Assert.Equal(HttpStatusCode.OK, openResp.StatusCode);
            revisions.Add(await ReadRevisionAsync());

            // 5. Lock schedule
            var lockResp = await client.PostAsync("/api/schedule/lock?weekOffset=0&referenceWeekStartDate=2026-10-05", null);
            Assert.Equal(HttpStatusCode.OK, lockResp.StatusCode);
            revisions.Add(await ReadRevisionAsync());

            // 6. Remove recipe
            var removeResp = await client.DeleteAsync("/api/schedule/day/2026-10-06/remove");
            Assert.Equal(HttpStatusCode.NoContent, removeResp.StatusCode);
            revisions.Add(await ReadRevisionAsync());

            // Verify strictly monotonic increase across all mutations
            for (var i = 1; i < revisions.Count; i++)
            {
                Assert.True(revisions[i] > revisions[i - 1],
                    $"Expected revision[{i}] ({revisions[i]}) > revision[{i - 1}] ({revisions[i - 1]})");
            }

            // Verify /api/bootstrap matches latest revision
            var bootstrapResp = await client.GetAsync("/api/bootstrap");
            Assert.Equal(HttpStatusCode.OK, bootstrapResp.StatusCode);
            using var bootstrapDoc = JsonDocument.Parse(await bootstrapResp.Content.ReadAsStringAsync());
            Assert.Equal(revisions[^1], bootstrapDoc.RootElement.GetProperty("data").GetProperty("currentWeek").GetProperty("revision").GetInt64());

            // Verify SSE connected carries latest revision
            using var streamReq = new HttpRequestMessage(HttpMethod.Get, "/api/stream");
            streamReq.Headers.Add("Cookie", $"x-family-member-id={factory.DefaultFamilyMemberId}");
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            var streamResp = await client.SendAsync(streamReq, HttpCompletionOption.ResponseHeadersRead, cts.Token);
            await using var stream = await streamResp.Content.ReadAsStreamAsync(cts.Token);
            using var reader = new StreamReader(stream);
            Assert.Equal("event: connected", await reader.ReadLineAsync(cts.Token));
            var connectedData = await reader.ReadLineAsync(cts.Token);
            using var connectedDoc = JsonDocument.Parse(connectedData!["data: ".Length..]);
            Assert.Equal(revisions[^1], connectedDoc.RootElement.GetProperty("schedule").GetProperty("revision").GetInt64());

            // Verify SSE week_updated & slot_updated carried monotonic revisions
            var frames = ParseSseFrames(Encoding.UTF8.GetString(sseBody.ToArray()));
            var slotFrame = Assert.Single(frames, f => f.EventType == "slot_updated");
            Assert.True(slotFrame.Data.TryGetProperty("revision", out var slotRev) && slotRev.GetInt64() > 0);

            var weekFrames = frames.Where(f => f.EventType == "week_updated").ToList();
            Assert.NotEmpty(weekFrames);
            foreach (var wf in weekFrames)
            {
                Assert.True(wf.Data.GetProperty("schedule").GetProperty("revision").GetInt64() > 0);
            }
        }
        finally
        {
            manager.RemoveConnection(sseConnId);
        }
    }

    private static List<(string EventType, JsonElement Data)> ParseSseFrames(string raw)
    {
        var frames = new List<(string EventType, JsonElement Data)>();
        foreach (var block in raw.Split("\n\n", StringSplitOptions.RemoveEmptyEntries))
        {
            var lines = block.Split('\n', StringSplitOptions.RemoveEmptyEntries);
            if (lines.Length >= 2 && lines[0].StartsWith("event: ", StringComparison.Ordinal) && lines[1].StartsWith("data: ", StringComparison.Ordinal))
            {
                var eventType = lines[0]["event: ".Length..].Trim();
                using var doc = JsonDocument.Parse(lines[1]["data: ".Length..].Trim());
                frames.Add((eventType, doc.RootElement.Clone()));
            }
        }
        return frames;
    }

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }
}
