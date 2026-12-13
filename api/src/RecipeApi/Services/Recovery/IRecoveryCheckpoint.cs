namespace RecipeApi.Services;

public interface IRecoveryCheckpoint
{
    Task ReachedAsync(string name, CancellationToken ct);
}

public sealed class NoOpRecoveryCheckpoint : IRecoveryCheckpoint
{
    public Task ReachedAsync(string name, CancellationToken ct) => Task.CompletedTask;
}
