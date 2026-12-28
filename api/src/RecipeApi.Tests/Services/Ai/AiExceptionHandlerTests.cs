using System.ClientModel;
using System.ClientModel.Primitives;
using Microsoft.Extensions.Logging;
using Moq;
using RecipeApi.Services.Ai;
using Xunit;

namespace RecipeApi.Tests.Services.Ai;

public class AiExceptionHandlerTests
{
    private readonly AiExceptionHandler _handler;
    private readonly Mock<ILogger<AiExceptionHandler>> _loggerMock;

    public AiExceptionHandlerTests()
    {
        _loggerMock = new Mock<ILogger<AiExceptionHandler>>();
        _handler = new AiExceptionHandler(new RecipeApi.Services.SystemClock(), _loggerMock.Object);
    }

    [Fact]
    public void IsTransient_ShouldReturnTrue_For503ClientResultException()
    {
        var mockResponse = new Mock<PipelineResponse>();
        mockResponse.SetupGet(r => r.Status).Returns(503);
        var ex = new ClientResultException(mockResponse.Object);

        var result = _handler.IsTransient(ex);

        Assert.True(result);
    }

    [Fact]
    public void IsTransient_ShouldReturnFalse_For400ClientResultException()
    {
        var mockResponse = new Mock<PipelineResponse>();
        mockResponse.SetupGet(r => r.Status).Returns(400);
        var ex = new ClientResultException(mockResponse.Object);

        var result = _handler.IsTransient(ex);

        Assert.False(result);
    }

    [Fact]
    public void IsTransient_ShouldReturnTrue_ForTimeoutException()
    {
        var ex = new TimeoutException("Operation timed out");

        var result = _handler.IsTransient(ex);

        Assert.True(result);
    }

    [Fact]
    public void IsTransient_ShouldReturnTrue_ForTaskCanceledException_WithTimeout()
    {
        var ex = new TaskCanceledException("The request was canceled due to the configured HttpClient.Timeout of 300 seconds elapsing.");

        var result = _handler.IsTransient(ex);

        Assert.True(result);
    }

    [Fact]
    public void IsTransient_ShouldReturnTrue_ForHtmlErrorResponse()
    {
        var ex = new Exception("The provider returned an error: <!DOCTYPE html><html>...</html>");

        var result = _handler.IsTransient(ex);

        Assert.True(result);
    }

    [Fact]
    public void IsTransient_ShouldReturnTrue_ForHttpRequestException_408()
    {
        var ex = new HttpRequestException("Request timeout", null, System.Net.HttpStatusCode.RequestTimeout);

        var result = _handler.IsTransient(ex);

        Assert.True(result);
    }

    [Fact]
    public void MapException_ShouldCaptureStatusCode()
    {
        var mockResponse = new Mock<PipelineResponse>();
        mockResponse.SetupGet(r => r.Status).Returns(503);
        var ex = new ClientResultException(mockResponse.Object);

        var detail = _handler.MapException(ex, "test-model");

        Assert.Equal(503, detail.StatusCode);
        Assert.Equal("test-model", detail.ModelId);
        Assert.Equal("OpenAI/Gemini", detail.Provider);
    }

    [Fact]
    public void MapException_ShouldMapRecitationContentFilterFinishReason()
    {
        var ex = new ArgumentOutOfRangeException("value", "content_filter: RECITATION", "Unknown ChatFinishReason value.");

        var detail = _handler.MapException(ex, "gemini-test");

        Assert.Equal("OpenAI/Gemini", detail.Provider);
        Assert.Equal("ai_recitation_blocked", detail.ErrorCode);
        Assert.Contains("recitation", detail.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("content_filter: RECITATION", detail.Message);
    }

    [Fact]
    public void MapException_ShouldMapGenericContentFilterFinishReason()
    {
        var ex = new ArgumentOutOfRangeException("value", "content_filter: SAFETY", "Unknown ChatFinishReason value.");

        var detail = _handler.MapException(ex, "gemini-test");

        Assert.Equal("OpenAI/Gemini", detail.Provider);
        Assert.Equal("ai_content_filtered", detail.ErrorCode);
        Assert.Contains("content filter", detail.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("content_filter: SAFETY", detail.Message);
    }

    [Fact]
    public void IsTransient_ShouldReturnFalse_ForRecitationContentFilterFinishReason()
    {
        var ex = new ArgumentOutOfRangeException("value", "content_filter: RECITATION", "Unknown ChatFinishReason value.");

        var result = _handler.IsTransient(ex);

        Assert.False(result);
    }

    [Fact]
    public void MapException_ShouldTruncateOversizedResponseBody_WhilePreservingErrorCodeAndMessage()
    {
        var padding = new string('x', 3000);
        var json = "{\"error\":{\"code\":\"rate_limit_exceeded\",\"message\":\"Quota exceeded\",\"details\":\"" + padding + "\"}}";
        var mockResponse = new Mock<PipelineResponse>();
        mockResponse.SetupGet(r => r.Status).Returns(429);
        mockResponse.SetupGet(r => r.Content).Returns(BinaryData.FromString(json));
        var ex = new ClientResultException(mockResponse.Object);

        var detail = _handler.MapException(ex, "gemini-test");

        Assert.Equal(429, detail.StatusCode);
        Assert.Equal("rate_limit_exceeded", detail.ErrorCode);
        Assert.Equal("Quota exceeded", detail.Message);
        Assert.NotNull(detail.ResponseBody);
        Assert.Equal(AiExceptionHandler.MaxResponseBodyLength, detail.ResponseBody.Length);
        Assert.EndsWith("...[truncated]", detail.ResponseBody, StringComparison.Ordinal);
    }

    [Fact]
    public void MapException_ShouldLeaveShortResponseBodyUntruncated()
    {
        var json = """{"error":{"code":"bad_request","message":"Invalid input"}}""";
        var mockResponse = new Mock<PipelineResponse>();
        mockResponse.SetupGet(r => r.Status).Returns(400);
        mockResponse.SetupGet(r => r.Content).Returns(BinaryData.FromString(json));
        var ex = new ClientResultException(mockResponse.Object);

        var detail = _handler.MapException(ex, "gemini-test");

        Assert.Equal(400, detail.StatusCode);
        Assert.Equal("bad_request", detail.ErrorCode);
        Assert.Equal("Invalid input", detail.Message);
        Assert.Equal(json, detail.ResponseBody);
    }
}
