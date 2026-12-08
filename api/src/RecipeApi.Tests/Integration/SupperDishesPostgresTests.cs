using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed class SupperDishesPostgresTests(ITestOutputHelper output)
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-12T12:00:00Z"); // Monday 2026-10-12
    private static readonly DateOnly Monday = new(2026, 10, 12);
    private static readonly DateOnly Thursday = new(2026, 10, 15);
    private static readonly DateOnly Saturday = new(2026, 10, 17);
    private static readonly DateOnly Sunday = new(2026, 10, 18);

    private static string ReadSql(string name)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            var path = Path.Combine(directory.FullName, "api", "database", name);
            if (File.Exists(path)) return File.ReadAllText(path);
            directory = directory.Parent;
        }
        throw new FileNotFoundException(name);
    }

    private static string StripSupperDishesDdl(string schemaSql)
    {
        var lines = schemaSql.Split('\n');
        var result = new List<string>(lines.Length);
        var skippingTable = false;
        foreach (var line in lines)
        {
            if (line.StartsWith("CREATE TABLE supper_dishes", StringComparison.OrdinalIgnoreCase) ||
                line.StartsWith("CREATE TABLE IF NOT EXISTS supper_dishes", StringComparison.OrdinalIgnoreCase))
            {
                skippingTable = true;
                continue;
            }
            if (skippingTable)
            {
                if (line.TrimStart().StartsWith(");", StringComparison.Ordinal))
                    skippingTable = false;
                continue;
            }
            if (line.Contains("supper_dishes", StringComparison.OrdinalIgnoreCase))
                continue;
            result.Add(line);
        }
        return string.Join('\n', result);
    }

    [PostgresFact]
    public async Task SchemaAndCompatibility_CreateSupperDishes_ReconcileBackfillAndRollForward_AndCascadeDelete()
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        var dbFresh = $"wfs_dishes_fresh_{Guid.NewGuid():N}";
        var dbUpgrade = $"wfs_dishes_upg_{Guid.NewGuid():N}";
        await using var admin = new NpgsqlConnection(settings.ConnectionString);
        await admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(admin, dbFresh);
        await PostgresScript.CreateDatabaseAsync(admin, dbUpgrade);
        try
        {
            // 1. Fresh schema.sql creates supper_dishes table, index, and constraints.
            settings.Database = dbFresh;
            await using (var conn = new NpgsqlConnection(settings.ConnectionString))
            {
                await conn.OpenAsync();
                await PostgresScript.ExecuteAsync(conn, ReadSql("schema.sql"));

                await using var existsCmd = new NpgsqlCommand("SELECT to_regclass('public.supper_dishes')::text", conn);
                Assert.Equal("supper_dishes", await existsCmd.ExecuteScalarAsync());

                await using var idxCmd = new NpgsqlCommand("SELECT to_regclass('public.supper_dishes_recipe_id_idx')::text", conn);
                Assert.Equal("supper_dishes_recipe_id_idx", await idxCmd.ExecuteScalarAsync());
            }

            // 2. Upgrade path: pre-dish schema -> populate calendar_events -> run compatibility.sql -> verify backfill and ON DELETE CASCADE.
            settings.Database = dbUpgrade;
            await using (var conn = new NpgsqlConnection(settings.ConnectionString))
            {
                await conn.OpenAsync();
                await PostgresScript.ExecuteAsync(conn, BuildPreChangeSchemaSql(ReadSql("schema.sql")));

                var lasagnaId = Guid.NewGuid();
                var saladId = Guid.NewGuid();
                var tiramisuId = Guid.NewGuid();
                var tacosId = Guid.NewGuid();

                await using (var seedRecipes = new NpgsqlCommand("""
                    INSERT INTO recipes (id, rating, is_discoverable, is_ready, name, meal_types) VALUES
                        (@lasagna, 2, true, true, 'Lasagna', ARRAY['Supper']),
                        (@salad, 2, true, true, 'Caesar Salad', ARRAY['Sides']),
                        (@tiramisu, 2, true, true, 'Tiramisu', ARRAY['Dessert']),
                        (@tacos, 2, true, true, 'Tacos', ARRAY['Supper']);
                    """, conn))
                {
                    seedRecipes.Parameters.AddWithValue("lasagna", lasagnaId);
                    seedRecipes.Parameters.AddWithValue("salad", saladId);
                    seedRecipes.Parameters.AddWithValue("tiramisu", tiramisuId);
                    seedRecipes.Parameters.AddWithValue("tacos", tacosId);
                    await seedRecipes.ExecuteNonQueryAsync();
                }

                var evtPlanned = Guid.NewGuid();
                var evtPrepared = Guid.NewGuid();
                var evtLegacyCooked = Guid.NewGuid();
                var evtOrderIn = Guid.NewGuid();

                await using (var seedEvents = new NpgsqlCommand("""
                    INSERT INTO calendar_events (id, recipe_id, date, status, prepared_on, prepared_at_utc) VALUES
                        (@planned, @lasagna, '2026-10-14', 0, NULL, NULL),
                        (@prepared, @salad, '2026-10-13', 2, '2026-10-13', '2026-10-13T18:00:00Z'),
                        (@legacyCooked, @tiramisu, '2026-10-12', 2, NULL, NULL),
                        (@orderIn, NULL, '2026-10-15', 3, NULL, NULL);
                    UPDATE calendar_events SET non_cooking_kind = 'order_in' WHERE id = @orderIn;
                    """, conn))
                {
                    seedEvents.Parameters.AddWithValue("planned", evtPlanned);
                    seedEvents.Parameters.AddWithValue("prepared", evtPrepared);
                    seedEvents.Parameters.AddWithValue("legacyCooked", evtLegacyCooked);
                    seedEvents.Parameters.AddWithValue("orderIn", evtOrderIn);
                    seedEvents.Parameters.AddWithValue("lasagna", lasagnaId);
                    seedEvents.Parameters.AddWithValue("salad", saladId);
                    seedEvents.Parameters.AddWithValue("tiramisu", tiramisuId);
                    await seedEvents.ExecuteNonQueryAsync();
                }

                await PostgresScript.ExecuteAsync(conn, ReadSql("compatibility.sql"));

                // Verify backfilled rows
                var backfilled = new Dictionary<Guid, (Guid RecipeId, string Role, short Position, DateOnly? PreparedOn)>();
                await using (var readCmd = new NpgsqlCommand("SELECT occurrence_id, recipe_id, role, position, prepared_on FROM supper_dishes", conn))
                await using (var reader = await readCmd.ExecuteReaderAsync())
                {
                    while (await reader.ReadAsync())
                    {
                        backfilled[reader.GetGuid(0)] = (
                            reader.GetGuid(1),
                            reader.GetString(2),
                            reader.GetInt16(3),
                            reader.IsDBNull(4) ? null : reader.GetFieldValue<DateOnly>(4));
                    }
                }

                Assert.Equal(3, backfilled.Count);
                Assert.Equal((lasagnaId, "main", (short)0, (DateOnly?)null), backfilled[evtPlanned]);
                Assert.Equal((saladId, "side", (short)0, new DateOnly(2026, 10, 13)), backfilled[evtPrepared]);
                Assert.Equal((tiramisuId, "dessert", (short)0, (DateOnly?)null), backfilled[evtLegacyCooked]);
                Assert.False(backfilled.ContainsKey(evtOrderIn));

                // Check constraints: invalid role and mismatched prepared_on/prepared_at_utc rejected
                await using (var badRole = new NpgsqlCommand("INSERT INTO supper_dishes (occurrence_id, recipe_id, role, position) VALUES (@occ, @rec, 'snack', 1)", conn))
                {
                    badRole.Parameters.AddWithValue("occ", evtPlanned);
                    badRole.Parameters.AddWithValue("rec", tacosId);
                    var ex = await Assert.ThrowsAsync<PostgresException>(() => badRole.ExecuteNonQueryAsync());
                    Assert.Equal("23514", ex.SqlState);
                }
                await using (var badPair = new NpgsqlCommand("INSERT INTO supper_dishes (occurrence_id, recipe_id, role, position, prepared_on) VALUES (@occ, @rec, 'main', 1, '2026-10-14')", conn))
                {
                    badPair.Parameters.AddWithValue("occ", evtPlanned);
                    badPair.Parameters.AddWithValue("rec", tacosId);
                    var ex = await Assert.ThrowsAsync<PostgresException>(() => badPair.ExecuteNonQueryAsync());
                    Assert.Equal("23514", ex.SqlState);
                }

                // Add a side dish to evtPlanned and verify idempotent compatibility preserves it
                await using (var addSide = new NpgsqlCommand("INSERT INTO supper_dishes (occurrence_id, recipe_id, role, position) VALUES (@occ, @rec, 'side', 1)", conn))
                {
                    addSide.Parameters.AddWithValue("occ", evtPlanned);
                    addSide.Parameters.AddWithValue("rec", saladId);
                    await addSide.ExecuteNonQueryAsync();
                }
                await PostgresScript.ExecuteAsync(conn, ReadSql("compatibility.sql"));

                await using (var countCmd = new NpgsqlCommand("SELECT count(*) FROM supper_dishes WHERE occurrence_id = @occ", conn))
                {
                    countCmd.Parameters.AddWithValue("occ", evtPlanned);
                    Assert.Equal(2L, (long)(await countCmd.ExecuteScalarAsync())!);
                }

                // ON DELETE CASCADE: deleting evtPlanned deletes all its supper_dishes rows
                await using (var deleteEventCmd = new NpgsqlCommand("DELETE FROM calendar_events WHERE id = @occ", conn))
                {
                    deleteEventCmd.Parameters.AddWithValue("occ", evtPlanned);
                    await deleteEventCmd.ExecuteNonQueryAsync();
                }
                await using (var cascadeCmd = new NpgsqlCommand("SELECT count(*) FROM supper_dishes WHERE occurrence_id = @occ", conn))
                {
                    cascadeCmd.Parameters.AddWithValue("occ", evtPlanned);
                    Assert.Equal(0L, (long)(await cascadeCmd.ExecuteScalarAsync())!);
                }
            }
        }
        finally
        {
            await PostgresScript.DropDatabaseAsync(admin, dbFresh);
            await PostgresScript.DropDatabaseAsync(admin, dbUpgrade);
        }
    }

    [PostgresFact]
    public async Task CompatibilityMigration_RewritesConstraint_GuardsUnbackfilledRows_AndDropsRecipeId()
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        var dbGuard = $"wfs_dishes_guard_{Guid.NewGuid():N}";
        var dbDrop = $"wfs_dishes_drop_{Guid.NewGuid():N}";
        await using var admin = new NpgsqlConnection(settings.ConnectionString);
        await admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(admin, dbGuard);
        await PostgresScript.CreateDatabaseAsync(admin, dbDrop);
        try
        {
            var preChangeSchema = BuildPreChangeSchemaSql(ReadSql("schema.sql"));
            var compatibilitySql = ReadSql("compatibility.sql");

            // (a) Un-backfilled calendar_events row fails pre-drop guard cleanly without losing data or dropping recipe_id.
            settings.Database = dbGuard;
            await using (var conn = new NpgsqlConnection(settings.ConnectionString))
            {
                await conn.OpenAsync();
                await PostgresScript.ExecuteAsync(conn, preChangeSchema);
                await PostgresScript.ExecuteAsync(conn, """
                    CREATE TABLE IF NOT EXISTS supper_dishes (
                        occurrence_id   uuid NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
                        recipe_id       uuid NOT NULL REFERENCES recipes(id),
                        role            text NOT NULL CHECK (role IN ('main','side','dessert','appetizer','beverage')),
                        position        smallint NOT NULL,
                        prepared_on     date,
                        prepared_at_utc timestamptz,
                        PRIMARY KEY (occurrence_id, recipe_id)
                    );
                    """);

                var recipeId = Guid.NewGuid();
                var evtId = Guid.NewGuid();
                await using (var seed = new NpgsqlCommand("""
                    INSERT INTO recipes (id, rating, is_discoverable, is_ready, name, meal_types)
                    VALUES (@rec, 2, true, true, 'Lasagna', ARRAY['Supper']);
                    INSERT INTO calendar_events (id, recipe_id, date, status)
                    VALUES (@occ, @rec, '2026-10-14', 0);
                    """, conn))
                {
                    seed.Parameters.AddWithValue("rec", recipeId);
                    seed.Parameters.AddWithValue("occ", evtId);
                    await seed.ExecuteNonQueryAsync();
                }

                const string startMarker = "-- supper_dishes_pre_drop_guard:start";
                const string endMarker = "-- supper_dishes_pre_drop_guard:end";
                var startIdx = compatibilitySql.IndexOf(startMarker, StringComparison.Ordinal);
                var endIdx = compatibilitySql.IndexOf(endMarker, StringComparison.Ordinal);
                Assert.True(startIdx >= 0 && endIdx > startIdx, "Expected pre-drop guard markers in compatibility.sql");
                var guardSql = compatibilitySql[startIdx..(endIdx + endMarker.Length)];

                var ex = await Assert.ThrowsAsync<PostgresException>(() => PostgresScript.ExecuteAsync(conn, guardSql));
                Assert.Contains("supper_dishes", ex.Message, StringComparison.OrdinalIgnoreCase);

                await using var colCheck = new NpgsqlCommand("""
                    SELECT EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'calendar_events' AND column_name = 'recipe_id'
                    )
                    """, conn);
                Assert.True((bool)(await colCheck.ExecuteScalarAsync())!);
            }

            // (b) Migrating a populated pre-change schema rewrites calendar_events_non_cooking_check, preserves backfilled dishes, and drops recipe_id.
            settings.Database = dbDrop;
            await using (var conn = new NpgsqlConnection(settings.ConnectionString))
            {
                await conn.OpenAsync();
                await PostgresScript.ExecuteAsync(conn, preChangeSchema);

                var lasagnaId = Guid.NewGuid();
                var saladId = Guid.NewGuid();
                await using (var seedRecipes = new NpgsqlCommand("""
                    INSERT INTO recipes (id, rating, is_discoverable, is_ready, name, meal_types) VALUES
                        (@lasagna, 2, true, true, 'Lasagna', ARRAY['Supper']),
                        (@salad, 2, true, true, 'Caesar Salad', ARRAY['Sides']);
                    """, conn))
                {
                    seedRecipes.Parameters.AddWithValue("lasagna", lasagnaId);
                    seedRecipes.Parameters.AddWithValue("salad", saladId);
                    await seedRecipes.ExecuteNonQueryAsync();
                }

                var evtMeal = Guid.NewGuid();
                var evtPrepared = Guid.NewGuid();
                var evtOrderIn = Guid.NewGuid();
                await using (var seedEvents = new NpgsqlCommand("""
                    INSERT INTO calendar_events (id, recipe_id, date, status, prepared_on, prepared_at_utc) VALUES
                        (@meal, @lasagna, '2026-10-14', 0, NULL, NULL),
                        (@prepared, @salad, '2026-10-13', 2, '2026-10-13', '2026-10-13T18:00:00Z'),
                        (@orderIn, NULL, '2026-10-15', 3, NULL, NULL);
                    UPDATE calendar_events SET non_cooking_kind = 'order_in' WHERE id = @orderIn;
                    """, conn))
                {
                    seedEvents.Parameters.AddWithValue("meal", evtMeal);
                    seedEvents.Parameters.AddWithValue("prepared", evtPrepared);
                    seedEvents.Parameters.AddWithValue("orderIn", evtOrderIn);
                    seedEvents.Parameters.AddWithValue("lasagna", lasagnaId);
                    seedEvents.Parameters.AddWithValue("salad", saladId);
                    await seedEvents.ExecuteNonQueryAsync();
                }

                await PostgresScript.ExecuteAsync(conn, compatibilitySql);
                // Must also be idempotent once recipe_id is already gone.
                await PostgresScript.ExecuteAsync(conn, compatibilitySql);

                await using (var colCheck = new NpgsqlCommand("""
                    SELECT EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'calendar_events' AND column_name = 'recipe_id'
                    )
                    """, conn))
                {
                    Assert.False((bool)(await colCheck.ExecuteScalarAsync())!);
                }

                await using (var idxCheck = new NpgsqlCommand("SELECT to_regclass('public.idx_calendar_events_recipe_id')::text", conn))
                {
                    Assert.Null(await idxCheck.ExecuteScalarAsync() as string);
                }

                await using (var chkDef = new NpgsqlCommand("""
                    SELECT pg_get_constraintdef(oid)
                    FROM pg_constraint
                    WHERE conname = 'calendar_events_non_cooking_check' AND conrelid = 'calendar_events'::regclass
                    """, conn))
                {
                    var def = (string)(await chkDef.ExecuteScalarAsync())!;
                    Assert.DoesNotContain("recipe_id", def, StringComparison.OrdinalIgnoreCase);
                }

                var dishes = new Dictionary<Guid, (Guid RecipeId, string Role, short Position, DateOnly? PreparedOn)>();
                await using (var readCmd = new NpgsqlCommand("SELECT occurrence_id, recipe_id, role, position, prepared_on FROM supper_dishes", conn))
                await using (var reader = await readCmd.ExecuteReaderAsync())
                {
                    while (await reader.ReadAsync())
                    {
                        dishes[reader.GetGuid(0)] = (
                            reader.GetGuid(1),
                            reader.GetString(2),
                            reader.GetInt16(3),
                            reader.IsDBNull(4) ? null : reader.GetFieldValue<DateOnly>(4));
                    }
                }
                Assert.Equal(2, dishes.Count);
                Assert.Equal((lasagnaId, "main", (short)0, (DateOnly?)null), dishes[evtMeal]);
                Assert.Equal((saladId, "side", (short)0, new DateOnly(2026, 10, 13)), dishes[evtPrepared]);
                Assert.False(dishes.ContainsKey(evtOrderIn));
            }
        }
        finally
        {
            await PostgresScript.DropDatabaseAsync(admin, dbGuard);
            await PostgresScript.DropDatabaseAsync(admin, dbDrop);
        }
    }

    private static string BuildPreChangeSchemaSql(string currentSchemaSql)
    {
        var stripped = StripSupperDishesDdl(currentSchemaSql);
        if (!stripped.Contains("recipe_id uuid REFERENCES recipes(id)", StringComparison.Ordinal))
        {
            stripped = stripped.Replace(
                "CREATE TABLE calendar_events (\n    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),",
                "CREATE TABLE calendar_events (\n    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n    recipe_id uuid REFERENCES recipes(id) ON DELETE CASCADE,",
                StringComparison.Ordinal);
            stripped = stripped.Replace(
                "non_cooking_kind IS NOT NULL AND status = 3 AND",
                "non_cooking_kind IS NOT NULL AND status = 3 AND recipe_id IS NULL AND",
                StringComparison.Ordinal);
            stripped += "\nCREATE INDEX IF NOT EXISTS idx_calendar_events_recipe_id ON calendar_events (recipe_id);\n";
        }
        return stripped;
    }

    [PostgresFact]
    public async Task DishEndpoints_AndWeekGroceries_WorkEndToEndWithPostgres()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            var publisherMock = new Mock<IScheduleEventPublisher>();
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
                clock,
                new()
                {
                    ["Calendar:TimeZone"] = "UTC",
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                },
                configureServices: services =>
                {
                    services.AddScoped<IScheduleEventPublisher>(_ => publisherMock.Object);
                });

            var lasagnaId = Guid.NewGuid();
            var saladId = Guid.NewGuid();
            var tiramisuId = Guid.NewGuid();
            var bruschettaId = Guid.NewGuid();
            var eggsId = Guid.NewGuid();
            var shakshukaId = Guid.NewGuid();
            var curryId = Guid.NewGuid();
            var thuSideId = Guid.NewGuid();
            var roastId = Guid.NewGuid();
            var garlicBreadId = Guid.NewGuid();

            using (var seedScope = factory.Services.CreateScope())
            {
                var db = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                db.Recipes.AddRange(
                    BuildRecipe(lasagnaId, "Homemade Lasagna", ["Supper"], 4, [("pasta sheets", "400", "g")]),
                    BuildRecipe(saladId, "Caesar Salad", ["Sides"], 2, [("romaine lettuce", "1", null)]),
                    BuildRecipe(tiramisuId, "Tiramisu", ["Dessert"], 6, [("mascarpone", "300", "g")]),
                    BuildRecipe(bruschettaId, "Bruschetta", ["Appetizer"], 4, [("baguette", "1", null)]),
                    BuildRecipe(eggsId, "Eggs Benedict", ["Breakfast"], 2, [("eggs", "4", null)]),
                    BuildRecipe(shakshukaId, "Shakshuka", ["Supper"], 4, [("tomatoes", "400", "g")]),
                    BuildRecipe(curryId, "Curry", ["Supper"], 4, [("chickpeas", "400", "g")]),
                    BuildRecipe(thuSideId, "Garden Side", ["Sides"], 4, [("cucumber", "1", null)]),
                    BuildRecipe(roastId, "Roast Chicken", ["Supper"], 4, [("chicken", "1", null)]),
                    BuildRecipe(garlicBreadId, "Garlic Bread", ["Sides"], 4, [("garlic", "2", null)]));
                db.FamilySettings.Add(new FamilySetting
                {
                    Key = SupperServingsService.DefaultKey,
                    Value = JsonSerializer.SerializeToElement(new { servings = 8 })
                });
                await db.SaveChangesAsync();

                var scheduleSvc = seedScope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
                await scheduleSvc.AssignRecipeAsync(new AssignScheduleDto(0, 5, lasagnaId), referenceWeekStartDate: Monday); // Saturday
                await scheduleSvc.AssignRecipeAsync(new AssignScheduleDto(0, 6, eggsId), referenceWeekStartDate: Monday);    // Sunday
                await scheduleSvc.AssignRecipeAsync(new AssignScheduleDto(0, 3, thuSideId), referenceWeekStartDate: Monday); // Thursday
            }

            using var client = factory.CreateAuthenticatedClient();
            client.DefaultRequestHeaders.Add("X-SSE-Connection-ID", "conn-pg-1");

            // Read Saturday occurrenceId
            var initialSchedule = await client.GetFromJsonAsync<JsonElement>("/api/schedule?weekOffset=0");
            var satDay = initialSchedule.GetProperty("data").GetProperty("days")[5];
            var satOccId = satDay.GetProperty("occurrenceId").GetGuid();
            var sunOccId = initialSchedule.GetProperty("data").GetProperty("days")[6].GetProperty("occurrenceId").GetGuid();
            var thuOccId = initialSchedule.GetProperty("data").GetProperty("days")[3].GetProperty("occurrenceId").GetGuid();
            var initialRevision = initialSchedule.GetProperty("data").GetProperty("revision").GetInt64();

            // 1. Add Caesar Salad (side) and Tiramisu (dessert) to Saturday (Lasagna)
            var putSalad = await client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{saladId}", new { occurrenceId = satOccId });
            Assert.Equal(HttpStatusCode.OK, putSalad.StatusCode);
            var putTiramisu = await client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{tiramisuId}", new { occurrenceId = satOccId });
            Assert.Equal(HttpStatusCode.OK, putTiramisu.StatusCode);

            var tiramisuBody = await putTiramisu.Content.ReadFromJsonAsync<JsonElement>();
            var satDishes = tiramisuBody.GetProperty("data").GetProperty("plan").GetProperty("dishes");
            Assert.Equal(
                new[] { (lasagnaId, "main"), (saladId, "side"), (tiramisuId, "dessert") },
                satDishes.EnumerateArray().Select(d => (d.GetProperty("recipe").GetProperty("id").GetGuid(), d.GetProperty("role").GetString()!)).ToArray());

            // Dual-write check + grocery scaling check: Saturday's 3 dishes scaled to 8 portions (yields 4, 2, 6 -> 800g pasta, 4 romaine, 400g mascarpone)
            var weekAfterThree = await client.GetFromJsonAsync<JsonElement>("/api/schedule?weekOffset=0");
            var weekData = weekAfterThree.GetProperty("data");
            Assert.True(weekData.GetProperty("revision").GetInt64() > initialRevision);
            var groceries = weekData.GetProperty("groceryItems").EnumerateArray().ToList();
            AssertScaledGrocery(groceries, "pasta sheets", 800, lasagnaId);
            AssertScaledGrocery(groceries, "romaine lettuce", 4, saladId);
            AssertScaledGrocery(groceries, "mascarpone", 400, tiramisuId);

            // Verify publication fired
            publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), "conn-pg-1"), Times.AtLeastOnce);
            publisherMock.Verify(p => p.PublishFillTheGapInvalidatedAsync(0, Monday, "conn-pg-1"), Times.AtLeastOnce);

            // 2. Add Bruschetta (appetizer) -> [Lasagna, Bruschetta, Caesar Salad, Tiramisu]
            var putBruschetta = await client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{bruschettaId}", new { occurrenceId = satOccId });
            Assert.Equal(HttpStatusCode.OK, putBruschetta.StatusCode);
            var bruschettaBody = await putBruschetta.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(
                new[] { lasagnaId, bruschettaId, saladId, tiramisuId },
                bruschettaBody.GetProperty("data").GetProperty("plan").GetProperty("dishes").EnumerateArray().Select(d => d.GetProperty("recipe").GetProperty("id").GetGuid()).ToArray());

            // 3. Thursday (Garden Side side) + Curry (main) -> promotes Curry to headline
            var putCurry = await client.PutAsJsonAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{curryId}", new { occurrenceId = thuOccId });
            Assert.Equal(HttpStatusCode.OK, putCurry.StatusCode);
            var thuBody = await putCurry.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(
                new[] { curryId, thuSideId },
                thuBody.GetProperty("data").GetProperty("plan").GetProperty("dishes").EnumerateArray().Select(d => d.GetProperty("recipe").GetProperty("id").GetGuid()).ToArray());

            // 4. Partly prepared supper (mark Tiramisu prepared via SQL) still accepts Garlic Bread
            await using (var conn = new NpgsqlConnection(settings.ConnectionString))
            {
                await conn.OpenAsync();
                await using var prepCmd = new NpgsqlCommand("UPDATE supper_dishes SET prepared_on = '2026-10-16', prepared_at_utc = '2026-10-16T17:00:00Z' WHERE occurrence_id = @occ AND recipe_id = @rec", conn);
                prepCmd.Parameters.AddWithValue("occ", satOccId);
                prepCmd.Parameters.AddWithValue("rec", tiramisuId);
                await prepCmd.ExecuteNonQueryAsync();
            }
            var putGarlic = await client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{garlicBreadId}", new { occurrenceId = satOccId });
            Assert.Equal(HttpStatusCode.OK, putGarlic.StatusCode);
            var garlicData = (await putGarlic.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data");
            Assert.Equal(0, garlicData.GetProperty("status").GetInt32());
            var tiramisuEntry = garlicData.GetProperty("plan").GetProperty("dishes").EnumerateArray().Single(d => d.GetProperty("recipe").GetProperty("id").GetGuid() == tiramisuId);
            Assert.Equal("2026-10-16", tiramisuEntry.GetProperty("preparation").GetProperty("preparedOn").GetString());

            // 5. Remove Bruschetta -> groceries & dishes update; removing headline on Sunday promotes Shakshuka
            var delBruschetta = await client.DeleteAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{bruschettaId}?occurrenceId={satOccId}");
            Assert.Equal(HttpStatusCode.OK, delBruschetta.StatusCode);
            var afterDel = await client.GetFromJsonAsync<JsonElement>("/api/schedule?weekOffset=0");
            var afterGroceries = afterDel.GetProperty("data").GetProperty("groceryItems").EnumerateArray().ToList();
            Assert.DoesNotContain(afterGroceries, g => g.GetProperty("normalizedKey").GetString() == "baguette");

            // Sunday: Eggs Benedict + Shakshuka -> headline: true promotes Shakshuka; removing Shakshuka returns Eggs Benedict
            using var putShak = await client.PutAsJsonAsync($"/api/schedule/day/{Sunday:yyyy-MM-dd}/dishes/{shakshukaId}", new { occurrenceId = sunOccId });
            Assert.Equal(HttpStatusCode.OK, putShak.StatusCode);
            var promoteShak = await client.PutAsJsonAsync($"/api/schedule/day/{Sunday:yyyy-MM-dd}/dishes/{shakshukaId}", new { occurrenceId = sunOccId, headline = true });
            Assert.Equal(HttpStatusCode.OK, promoteShak.StatusCode);
            Assert.Equal(shakshukaId, (await promoteShak.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes")[0].GetProperty("recipe").GetProperty("id").GetGuid());
        });
    }

    [PostgresFact]
    public async Task PreparedPairCheck_AcceptsPairedValues_RejectsMismatchedNulls_AndAvoidsParenthesisDependentEquality()
    {
        var schemaSql = ReadSql("schema.sql");
        var compatibilitySql = ReadSql("compatibility.sql");
        Assert.DoesNotContain("IS NULL) = (", schemaSql, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("IS NULL) = (", compatibilitySql, StringComparison.OrdinalIgnoreCase);

        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var conn = new NpgsqlConnection(settings.ConnectionString);
            await conn.OpenAsync();

            var recipeUnprepared = Guid.NewGuid();
            var recipePaired = Guid.NewGuid();
            var recipeDateOnly = Guid.NewGuid();
            var recipeUtcOnly = Guid.NewGuid();
            var occId = Guid.NewGuid();

            await using (var seed = new NpgsqlCommand("""
                INSERT INTO recipes (id, rating, is_discoverable, is_ready, name, meal_types) VALUES
                    (@r1, 2, true, true, 'Soup', ARRAY['Supper']),
                    (@r2, 2, true, true, 'Salad', ARRAY['Sides']),
                    (@r3, 2, true, true, 'Bread', ARRAY['Sides']),
                    (@r4, 2, true, true, 'Fruit', ARRAY['Dessert']);
                INSERT INTO calendar_events (id, date, status) VALUES (@occ, '2026-10-16', 0);
                """, conn))
            {
                seed.Parameters.AddWithValue("r1", recipeUnprepared);
                seed.Parameters.AddWithValue("r2", recipePaired);
                seed.Parameters.AddWithValue("r3", recipeDateOnly);
                seed.Parameters.AddWithValue("r4", recipeUtcOnly);
                seed.Parameters.AddWithValue("occ", occId);
                await seed.ExecuteNonQueryAsync();
            }

            await using (var validCmd = new NpgsqlCommand("""
                INSERT INTO supper_dishes (occurrence_id, recipe_id, role, position, prepared_on, prepared_at_utc) VALUES
                    (@occ, @r1, 'main', 0, NULL, NULL),
                    (@occ, @r2, 'side', 1, '2026-10-16', '2026-10-16T17:00:00Z');
                """, conn))
            {
                validCmd.Parameters.AddWithValue("occ", occId);
                validCmd.Parameters.AddWithValue("r1", recipeUnprepared);
                validCmd.Parameters.AddWithValue("r2", recipePaired);
                await validCmd.ExecuteNonQueryAsync();
            }

            await using (var dateOnlyCmd = new NpgsqlCommand("""
                INSERT INTO supper_dishes (occurrence_id, recipe_id, role, position, prepared_on, prepared_at_utc)
                VALUES (@occ, @r3, 'side', 2, '2026-10-16', NULL);
                """, conn))
            {
                dateOnlyCmd.Parameters.AddWithValue("occ", occId);
                dateOnlyCmd.Parameters.AddWithValue("r3", recipeDateOnly);
                var ex = await Assert.ThrowsAsync<PostgresException>(() => dateOnlyCmd.ExecuteNonQueryAsync());
                Assert.Equal(PostgresErrorCodes.CheckViolation, ex.SqlState);
                Assert.Equal("supper_dishes_prepared_pair_check", ex.ConstraintName);
            }

            await using (var utcOnlyCmd = new NpgsqlCommand("""
                INSERT INTO supper_dishes (occurrence_id, recipe_id, role, position, prepared_on, prepared_at_utc)
                VALUES (@occ, @r4, 'dessert', 3, NULL, '2026-10-16T17:00:00Z');
                """, conn))
            {
                utcOnlyCmd.Parameters.AddWithValue("occ", occId);
                utcOnlyCmd.Parameters.AddWithValue("r4", recipeUtcOnly);
                var ex = await Assert.ThrowsAsync<PostgresException>(() => utcOnlyCmd.ExecuteNonQueryAsync());
                Assert.Equal(PostgresErrorCodes.CheckViolation, ex.SqlState);
                Assert.Equal("supper_dishes_prepared_pair_check", ex.ConstraintName);
            }
        });
    }

    private static Recipe BuildRecipe(Guid id, string name, string[] mealTypes, int servings, (string name, string amount, string? unit)[] lines)
    {
        return new Recipe
        {
            Id = id,
            Name = name,
            MealTypes = mealTypes,
            Servings = servings,
            IsReady = true,
            IsDiscoverable = true,
            Ingredients = JsonSerializer.Serialize(lines.Select(l => string.IsNullOrWhiteSpace(l.unit) ? $"{l.amount} {l.name}" : $"{l.amount} {l.unit} {l.name}")),
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent(lines.Select(l => (l.name, (string?)l.amount, l.unit)), servings),
        };
    }

    private static void AssertScaledGrocery(List<JsonElement> items, string normalizedKey, double expectedQty, Guid expectedContributor)
    {
        var item = Assert.Single(items, i => i.GetProperty("normalizedKey").GetString() == normalizedKey);
        Assert.Equal(expectedQty, item.GetProperty("quantity").ExactScalar(), 3);
        Assert.Contains(item.GetProperty("recipeIds").EnumerateArray().Select(x => x.GetGuid()), id => id == expectedContributor);
    }

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }
}
