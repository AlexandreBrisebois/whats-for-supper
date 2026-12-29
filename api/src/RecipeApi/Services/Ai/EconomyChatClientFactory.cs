using System.ClientModel;
using System.ClientModel.Primitives;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Options;
using OpenAI;
using RecipeApi.Data;
using RecipeApi.Services.Workflow;
using RecipeApi.Workflow.Exceptions;

namespace RecipeApi.Services.Ai;

public sealed class EconomyChatClientFactory(
    IHttpClientFactory httpClients,
    IOptions<GeminiOptions> gemini,
    IServiceScopeFactory scopes,
    IClock clock,
    TimeProvider time,
    ILogger<EconomyChatClientFactory> logger,
    ILoggerFactory loggerFactory)
{
    private const string HttpClientName = "gemini-economy";
    private static readonly TimeSpan CallTimeout = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan HeartbeatInterval = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan[] CapacityWaits = [TimeSpan.FromSeconds(30), TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(5)];

    public IChatClient RouteByTier(IChatClient fast, string? modelId = null) =>
        new TierChatClient(fast, CreateFlexClient(modelId ?? gemini.Value.ModelId), this);

    internal OpenAIClientOptions ClientOptions()
    {
        var http = httpClients.CreateClient(HttpClientName);
        http.Timeout = Timeout.InfiniteTimeSpan;
        var options = new OpenAIClientOptions
        {
            Endpoint = new Uri(gemini.Value.Endpoint),
            NetworkTimeout = CallTimeout,
            RetryPolicy = new CapacityRetryPolicy(time, logger),
            Transport = new HttpClientPipelineTransport(http)
        };
        options.AddPolicy(new FlexTierPolicy(), PipelinePosition.PerCall);
        return options;
    }

    private IChatClient CreateFlexClient(string modelId) =>
        new OpenAIClient(new ApiKeyCredential(gemini.Value.ApiKeyOrNone), ClientOptions())
            .GetChatClient(modelId)
            .AsIChatClient()
            .AsBuilder()
            .UseLogging(loggerFactory)
            .Build();

    private async Task KeepAliveAsync(Guid taskId, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(HeartbeatInterval, time, ct);
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().WorkflowTasks
                    .Where(x => x.TaskId == taskId && x.Status == Models.TaskStatus.Processing)
                    .ExecuteUpdateAsync(x => x.SetProperty(t => t.UpdatedAt, clock.UtcNow), ct);
            }
            catch (Exception ex)
            {
                if (ct.IsCancellationRequested) return;
                logger.LogWarning(ex, "Economy heartbeat failed for task {TaskId}; trying again in {Interval}", taskId, HeartbeatInterval);
            }
        }
    }

    private sealed class TierChatClient(IChatClient fast, IChatClient flex, EconomyChatClientFactory factory) : DelegatingChatClient(fast)
    {
        public override Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            WorkflowThrottle.EconomyTaskId is { } taskId
                ? AskFlexAsync(taskId, messages, options, cancellationToken)
                : base.GetResponseAsync(messages, options, cancellationToken);

        private async Task<ChatResponse> AskFlexAsync(Guid taskId, IEnumerable<ChatMessage> messages, ChatOptions? options, CancellationToken ct)
        {
            using var answered = CancellationTokenSource.CreateLinkedTokenSource(ct);
            var heartbeat = factory.KeepAliveAsync(taskId, answered.Token);
            try
            {
                return await flex.GetResponseAsync(messages, options, ct);
            }
            catch (ClientResultException ex) when (ex.Status == 503)
            {
                throw new TransientWorkflowException("The economy AI tier had no capacity.", ex);
            }
            finally
            {
                await answered.CancelAsync();
                await heartbeat;
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) flex.Dispose();
            base.Dispose(disposing);
        }
    }

    private sealed class CapacityRetryPolicy(TimeProvider time, ILogger logger) : ClientRetryPolicy(CapacityWaits.Length)
    {
        protected override TimeSpan GetNextDelay(PipelineMessage message, int tryCount)
        {
            var delay = base.GetNextDelay(message, tryCount);
            if (message.Response?.Status != 503) return delay;

            var wait = CapacityWaits[tryCount - 1];
            if (delay > wait) wait = delay;
            logger.LogWarning("Flex had no capacity on try {Try}; asking again in {Delay}", tryCount, wait);
            return wait;
        }

        protected override Task WaitAsync(TimeSpan delay, CancellationToken cancellationToken) => Task.Delay(delay, time, cancellationToken);
    }

    private sealed class FlexTierPolicy : PipelinePolicy
    {
        public override void Process(PipelineMessage message, IReadOnlyList<PipelinePolicy> pipeline, int currentIndex)
        {
            using var body = new MemoryStream();
            message.Request.Content!.WriteTo(body);
            AskForFlex(message.Request, body);
            ProcessNext(message, pipeline, currentIndex);
        }

        public override async ValueTask ProcessAsync(PipelineMessage message, IReadOnlyList<PipelinePolicy> pipeline, int currentIndex)
        {
            using var body = new MemoryStream();
            await message.Request.Content!.WriteToAsync(body, message.CancellationToken);
            AskForFlex(message.Request, body);
            await ProcessNextAsync(message, pipeline, currentIndex);
        }

        private static void AskForFlex(PipelineRequest request, MemoryStream body) =>
            request.Content = BinaryContent.Create(new BinaryData((byte[])
                [.. """{"service_tier":"flex","""u8, .. body.GetBuffer().AsSpan(1, (int)body.Length - 1)]));
    }
}
