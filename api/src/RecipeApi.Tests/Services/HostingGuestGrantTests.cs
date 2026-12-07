using RecipeApi.Services;
using RecipeApi.Services.Hosting;
using Xunit;

namespace RecipeApi.Tests.Services;

public class HostingGuestGrantTests
{
    [Fact]
    public void CreateAndParseGrant_RoundTripsValidClaims()
    {
        var secret = "test-hearth-secret-for-grants";
        var occasionId = Guid.NewGuid();
        var targetId = Guid.NewGuid();
        var ownerId = Guid.NewGuid();
        var now = new DateTimeOffset(2026, 5, 4, 12, 0, 0, TimeSpan.Zero);

        var token = HostingGuestAccessService.CreateHandoffGrant(
            secret, occasionId, targetId, ownerId, targetTokenVersion: 2, now, out var expiresAt);

        Assert.Equal(now.AddMinutes(30), expiresAt);
        var parsed = HostingGuestAccessService.ParseAndVerifyGrant(secret, token, now.AddMinutes(5));

        Assert.NotNull(parsed);
        Assert.Equal(occasionId, parsed.OccasionId);
        Assert.Equal(targetId, parsed.TargetParticipantId);
        Assert.Equal(ownerId, parsed.OwnerParticipantId);
        Assert.Equal(2, parsed.TargetTokenVersion);
    }

    [Fact]
    public void ParseAndVerifyGrant_RejectsExpiredWrongSecretAndTamperedTokens()
    {
        var secret = "test-hearth-secret-for-grants";
        var now = new DateTimeOffset(2026, 5, 4, 12, 0, 0, TimeSpan.Zero);
        var token = HostingGuestAccessService.CreateHandoffGrant(
            secret, Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), 1, now, out _);

        Assert.Throws<HostingForbiddenException>(() =>
            HostingGuestAccessService.ParseAndVerifyGrant(secret, token, now.AddMinutes(31)));
        Assert.Throws<HostingForbiddenException>(() =>
            HostingGuestAccessService.ParseAndVerifyGrant("wrong-secret", token, now.AddMinutes(1)));
        Assert.Throws<HostingForbiddenException>(() =>
            HostingGuestAccessService.ParseAndVerifyGrant(secret, token + "x", now.AddMinutes(1)));
    }
}
