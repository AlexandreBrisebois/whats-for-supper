using System.Runtime.CompilerServices;
using Microsoft.Extensions.AI;

namespace RecipeApi.Services.Ai;

public sealed class CapabilityGuardedChatClient(IChatClient inner, IAiCapabilityService aiCapability) : DelegatingChatClient(inner)
{
    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> chatMessages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        EnsureActive();
        try
        {
            return await base.GetResponseAsync(chatMessages, options, cancellationToken);
        }
        catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
        {
            await aiCapability.RecordExceptionAsync(ex, cancellationToken);
            throw;
        }
    }

    public override IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
        IEnumerable<ChatMessage> chatMessages,
        ChatOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        EnsureActive();
        return StreamWithGuardAsync(chatMessages, options, cancellationToken);
    }

    private async IAsyncEnumerable<ChatResponseUpdate> StreamWithGuardAsync(
        IEnumerable<ChatMessage> chatMessages,
        ChatOptions? options,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        await using var enumerator = base.GetStreamingResponseAsync(chatMessages, options, cancellationToken)
            .GetAsyncEnumerator(cancellationToken);

        while (true)
        {
            bool moved;
            try
            {
                moved = await enumerator.MoveNextAsync();
            }
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
            {
                await aiCapability.RecordExceptionAsync(ex, cancellationToken);
                throw;
            }

            if (!moved)
                yield break;

            yield return enumerator.Current;
        }
    }

    private void EnsureActive()
    {
        if (!aiCapability.IsActive)
        {
            throw new InvalidOperationException($"Outgoing AI chat calls are unavailable while AI status is {aiCapability.Status}.");
        }
    }
}
