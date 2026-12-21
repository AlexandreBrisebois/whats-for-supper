using System.ClientModel;
using Google.GenAI;
using Microsoft.Extensions.Options;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services.Ai;

public sealed class AiCapabilityService : IAiCapabilityService
{
    private readonly IOptions<GeminiOptions> _geminiOptions;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IClock _clock;
    private readonly ILogger<AiCapabilityService> _logger;
    private readonly Lock _gate = new();

    private AiCapabilityStatus _status;
    private AiPausedReason? _pausedReason;
    private DateTimeOffset? _checkedAt;

    public AiCapabilityService(
        IOptions<GeminiOptions> geminiOptions,
        IServiceScopeFactory scopeFactory,
        IHttpClientFactory httpClientFactory,
        IClock clock,
        ILogger<AiCapabilityService> logger)
    {
        _geminiOptions = geminiOptions;
        _scopeFactory = scopeFactory;
        _httpClientFactory = httpClientFactory;
        _clock = clock;
        _logger = logger;
        _status = string.IsNullOrWhiteSpace(geminiOptions.Value.ApiKey)
            ? AiCapabilityStatus.Unconfigured
            : AiCapabilityStatus.Active;
    }

    public AiCapabilityStatus Status
    {
        get { lock (_gate) return _status; }
    }

    public AiPausedReason? PausedReason
    {
        get { lock (_gate) return _pausedReason; }
    }

    public DateTimeOffset? CheckedAt
    {
        get { lock (_gate) return _checkedAt; }
    }

    public bool IsActive => Status == AiCapabilityStatus.Active;

    public AiCapabilityStatusDto ToDto()
    {
        lock (_gate)
        {
            return new AiCapabilityStatusDto
            {
                AiStatus = ToApiStatus(_status),
                AiPausedReason = ToApiPausedReason(_pausedReason),
                CheckedAt = _checkedAt
            };
        }
    }

    public static string ToApiStatus(AiCapabilityStatus status) => status switch
    {
        AiCapabilityStatus.Unconfigured => "unconfigured",
        AiCapabilityStatus.Paused => "paused",
        AiCapabilityStatus.Active => "active",
        _ => "unconfigured"
    };

    public static string? ToApiPausedReason(AiPausedReason? reason) => reason switch
    {
        AiPausedReason.LimitReached => "limit_reached",
        AiPausedReason.ServiceUnavailable => "service_unavailable",
        null => null,
        _ => null
    };

    public static bool IsHardFailure(Exception ex) => ClassifyHardFailure(ex) is not null;

    public static AiPausedReason? ClassifyHardFailure(Exception ex)
    {
        Exception? current = ex;
        for (var depth = 0; current is not null && depth < 6; depth++)
        {
            if (current is AggregateException agg)
            {
                foreach (var inner in agg.InnerExceptions)
                {
                    if (ClassifyHardFailure(inner) is { } innerReason)
                        return innerReason;
                }
                return null;
            }

            if (TryExtractStatusAndBody(current, out var statusCode, out var body)
                && ClassifyStatusAndBody(statusCode, body) is { } reason)
            {
                return reason;
            }

            current = current.InnerException;
        }

        return null;
    }

    public async Task<bool> RecordExceptionAsync(Exception ex, CancellationToken ct = default)
    {
        var reason = ClassifyHardFailure(ex);
        if (reason is null)
            return false;

        lock (_gate)
        {
            if (_status != AiCapabilityStatus.Active)
                return false;

            _status = AiCapabilityStatus.Paused;
            _pausedReason = reason;
            _checkedAt = _clock.UtcNow;
        }

        _logger.LogWarning(ex, "AI capability transitioned to Paused ({Reason}) due to hard provider rejection.", reason);
        await BroadcastStatusAsync(AiCapabilityStatus.Paused, reason);
        return true;
    }

    public async Task<AiCapabilityStatus> CheckAgainAsync(CancellationToken ct = default)
    {
        var options = _geminiOptions.Value;
        if (string.IsNullOrWhiteSpace(options.ApiKey))
        {
            lock (_gate)
            {
                _status = AiCapabilityStatus.Unconfigured;
                _pausedReason = null;
                _checkedAt = _clock.UtcNow;
            }
            return AiCapabilityStatus.Unconfigured;
        }

        AiCapabilityStatus nextStatus;
        AiPausedReason? nextReason;

        try
        {
            using var client = _httpClientFactory.CreateClient("ai-capability-probe");
            var origin = new Uri(new Uri(options.Endpoint).GetLeftPart(UriPartial.Authority));
            using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(origin, "/v1beta/models?pageSize=1"));
            request.Headers.Add("x-goog-api-key", options.ApiKey.Trim());

            using var response = await client.SendAsync(request, ct);
            if (response.IsSuccessStatusCode)
            {
                nextStatus = AiCapabilityStatus.Active;
                nextReason = null;
            }
            else
            {
                var statusCode = (int)response.StatusCode;
                var body = await response.Content.ReadAsStringAsync(ct);
                nextStatus = AiCapabilityStatus.Paused;
                nextReason = statusCode is 429 or 403 or 401 or 400
                    ? ClassifyStatusAndBody(statusCode, body) ?? AiPausedReason.LimitReached
                    : AiPausedReason.ServiceUnavailable;
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "AI capability probe failed.");
            nextStatus = AiCapabilityStatus.Paused;
            nextReason = ClassifyHardFailure(ex) ?? AiPausedReason.ServiceUnavailable;
        }

        bool changed;
        lock (_gate)
        {
            changed = _status != nextStatus || _pausedReason != nextReason;
            _status = nextStatus;
            _pausedReason = nextReason;
            _checkedAt = _clock.UtcNow;
        }

        if (changed)
            await BroadcastStatusAsync(nextStatus, nextReason);

        return nextStatus;
    }

    private async Task BroadcastStatusAsync(AiCapabilityStatus status, AiPausedReason? reason)
    {
        try
        {
            await using var scope = _scopeFactory.CreateAsyncScope();
            var publisher = scope.ServiceProvider.GetService<IScheduleEventPublisher>();
            if (publisher is not null)
            {
                await publisher.PublishAiStatusChangedAsync(ToApiStatus(status), ToApiPausedReason(reason));
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to broadcast ai_status_changed event.");
        }
    }

    private static bool TryExtractStatusAndBody(Exception ex, out int statusCode, out string body)
    {
        if (ex is ClientResultException cre)
        {
            statusCode = cre.Status;
            body = $"{cre.Message}\n{TryReadClientResultBody(cre)}";
            return true;
        }

        if (ex is ApiException apiEx)
        {
            statusCode = apiEx.StatusCode;
            body = apiEx.Message;
            return true;
        }

        if (ex is HttpRequestException hre && hre.StatusCode is { } httpStatus)
        {
            statusCode = (int)httpStatus;
            body = hre.Message;
            return true;
        }

        statusCode = 0;
        body = string.Empty;
        return false;
    }

    private static string TryReadClientResultBody(ClientResultException cre)
    {
        try
        {
            return cre.GetRawResponse()?.Content.ToString() ?? string.Empty;
        }
        catch
        {
            return string.Empty;
        }
    }

    private static AiPausedReason? ClassifyStatusAndBody(int statusCode, string body)
    {
        if (statusCode == 429)
        {
            if (body.Contains("RESOURCE_EXHAUSTED", StringComparison.OrdinalIgnoreCase)
                || body.Contains("quota", StringComparison.OrdinalIgnoreCase)
                || body.Contains("billing", StringComparison.OrdinalIgnoreCase)
                || body.Contains("limit: 0", StringComparison.OrdinalIgnoreCase)
                || body.Contains("limit:0", StringComparison.OrdinalIgnoreCase))
            {
                return AiPausedReason.LimitReached;
            }
            return null;
        }

        if (statusCode is 403 or 401)
            return AiPausedReason.LimitReached;

        if (statusCode == 400
            && (body.Contains("API_KEY_INVALID", StringComparison.OrdinalIgnoreCase)
                || body.Contains("API key not valid", StringComparison.OrdinalIgnoreCase)
                || body.Contains("invalid api key", StringComparison.OrdinalIgnoreCase)
                || body.Contains("invalid_api_key", StringComparison.OrdinalIgnoreCase)
                || body.Contains("invalid key", StringComparison.OrdinalIgnoreCase)))
        {
            return AiPausedReason.LimitReached;
        }

        return null;
    }
}

internal sealed class ActiveAiCapabilityService : IAiCapabilityService
{
    public static readonly ActiveAiCapabilityService Instance = new();
    public AiCapabilityStatus Status => AiCapabilityStatus.Active;
    public AiPausedReason? PausedReason => null;
    public DateTimeOffset? CheckedAt => null;
    public bool IsActive => true;
    public Task<bool> RecordExceptionAsync(Exception ex, CancellationToken ct = default) => Task.FromResult(false);
    public Task<AiCapabilityStatus> CheckAgainAsync(CancellationToken ct = default) => Task.FromResult(AiCapabilityStatus.Active);
}
