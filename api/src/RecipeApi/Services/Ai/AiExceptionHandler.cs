using System.ClientModel;
using System.Text.Json;
using Google.GenAI;
using RecipeApi.Models.Ai;

namespace RecipeApi.Services.Ai;

public class AiExceptionHandler(IClock clock, ILogger<AiExceptionHandler> logger)
{
    public const int MaxResponseBodyLength = 2048;
    private const string TruncationMarker = "...[truncated]";

    public AiErrorDetail MapException(Exception ex, string? modelId = null, string? endpoint = null)
    {
        var detail = new AiErrorDetail
        {
            Timestamp = clock.UtcNow,
            ModelId = modelId,
            Endpoint = endpoint,
            Message = ex.Message
        };

        if (ex is ClientResultException cre)
        {
            detail.Provider = "OpenAI/Gemini";
            detail.StatusCode = cre.Status;

            string? rawBody = null;
            try
            {
                var response = cre.GetRawResponse();
                if (response != null)
                {
                    rawBody = response.Content.ToString();
                }
            }
            catch
            {
            }

            if (!string.IsNullOrEmpty(rawBody))
            {
                try
                {
                    using var doc = JsonDocument.Parse(rawBody);
                    if (doc.RootElement.TryGetProperty("error", out var errorProp))
                    {
                        if (errorProp.TryGetProperty("message", out var msgProp))
                            detail.Message = msgProp.GetString();
                        if (errorProp.TryGetProperty("code", out var codeProp))
                            detail.ErrorCode = codeProp.GetString() ?? codeProp.GetRawText();
                    }
                }
                catch
                {
                }
            }

            detail.ResponseBody = TruncateResponseBody(rawBody);
        }
        else if (ex is ApiException apiEx)
        {
            detail.Provider = "Google.GenAI";
            detail.StatusCode = apiEx.StatusCode;
        }
        else if (ex is HttpRequestException hre)
        {
            detail.Provider = "Network/HTTP";
            detail.StatusCode = (int?)hre.StatusCode;
        }
        else if (ex is JsonException)
        {
            detail.Provider = "Data/Parser";
            detail.Message = "The AI returned an invalid or malformed response.";
        }
        else if (ex is ArgumentOutOfRangeException aoore &&
                 ((aoore.ActualValue?.ToString()?.Contains("content_filter", StringComparison.OrdinalIgnoreCase) ?? false) ||
                  aoore.Message.Contains("content_filter", StringComparison.OrdinalIgnoreCase)))
        {
            var actualReason = aoore.ActualValue?.ToString();
            if (string.IsNullOrWhiteSpace(actualReason))
            {
                actualReason = "content_filter";
            }

            detail.Provider = "OpenAI/Gemini";
            if (actualReason.Contains("RECITATION", StringComparison.OrdinalIgnoreCase) ||
                aoore.Message.Contains("RECITATION", StringComparison.OrdinalIgnoreCase))
            {
                detail.ErrorCode = "ai_recitation_blocked";
                detail.Message = $"The AI provider blocked the response due to a copyright/recitation filter ({actualReason}).";
            }
            else
            {
                detail.ErrorCode = "ai_content_filtered";
                detail.Message = $"The AI provider blocked the response due to its content filter ({actualReason}).";
            }
        }

        logger.LogWarning("Mapped AI exception to detail: {Detail}", detail.ToString());
        return detail;
    }

    public bool IsTransient(Exception ex)
    {
        if (AiCapabilityService.IsHardFailure(ex))
        {
            return false;
        }

        if (ex is ClientResultException cre)
        {
            return cre.Status == 429 || cre.Status == 503;
        }

        if (ex is ApiException apiEx)
        {
            return apiEx.StatusCode == 429 || apiEx.StatusCode == 503;
        }

        if (ex is HttpRequestException hre)
        {
            return hre.StatusCode == System.Net.HttpStatusCode.TooManyRequests ||
                   hre.StatusCode == System.Net.HttpStatusCode.ServiceUnavailable ||
                   hre.StatusCode == System.Net.HttpStatusCode.GatewayTimeout ||
                   hre.StatusCode == System.Net.HttpStatusCode.RequestTimeout;
        }

        if (ex is TimeoutException)
        {
            return true;
        }

        if (ex is TaskCanceledException tce)
        {
            return tce.InnerException is TimeoutException ||
                   tce.Message.Contains("timeout", StringComparison.OrdinalIgnoreCase) ||
                   tce.Message.Contains("canceled", StringComparison.OrdinalIgnoreCase);
        }

        if (ex.Message.Contains("<!DOCTYPE html>", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return false;
    }

    private static string? TruncateResponseBody(string? body)
    {
        if (string.IsNullOrEmpty(body) || body.Length <= MaxResponseBodyLength)
            return body;

        return string.Concat(body.AsSpan(0, MaxResponseBodyLength - TruncationMarker.Length), TruncationMarker);
    }
}
