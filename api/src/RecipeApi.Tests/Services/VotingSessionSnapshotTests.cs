using System.Text.Json;
using RecipeApi.Dto;
using Xunit;

namespace RecipeApi.Tests.Services;

public class VotingSessionSnapshotTests
{
    private const string Unowned = """
        {"incarnationId":"00000000-0000-4000-8000-000000000001","revision":1,"roundId":null,"weekStartDate":null,"phase":"unowned","requiredSlots":null,"coveredSlots":null,"candidateCount":null,"smartDefaults":null,"pendingDiscoveryMemberIds":[],"consensusThreshold":3}
        """;

    [Fact]
    public void UnownedSnapshot_AllowsExplicitNullCapacity()
    {
        var snapshot = JsonSerializer.Deserialize<VotingSessionSnapshot>(Unowned)!;
        Assert.Equal("unowned", snapshot.Phase);
        Assert.Null(snapshot.RequiredSlots);
        Assert.Null(snapshot.SmartDefaults);
        Assert.Empty(snapshot.PendingDiscoveryMemberIds);
    }

    [Fact]
    public void Snapshot_RequiresNullableFieldsToBePresent()
    {
        var missing = Unowned.Replace("\"roundId\":null,", "");
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<VotingSessionSnapshot>(missing));
    }

    [Fact]
    public void Snapshot_RequiresPendingDiscoveryMemberIdsToBePresent()
    {
        var missing = Unowned.Replace(",\"pendingDiscoveryMemberIds\":[]", "");
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<VotingSessionSnapshot>(missing));
    }
}
