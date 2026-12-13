using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Data;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/stream")]
[SkipWrapping]
public class StreamController(SseConnectionManager manager, ScheduleReadService scheduleRead, RecipeDbContext db, DemoModeOptions demoMode, RecoveryBoundary? recovery = null) : ControllerBase
{
    private readonly SseConnectionManager _manager = manager;
    private readonly ScheduleReadService _scheduleRead = scheduleRead;

    [HttpGet]
    public async Task Stream(CancellationToken cancellationToken)
    {
        if (!Request.Cookies.TryGetValue("x-family-member-id", out var memberIdStr)
            || !Guid.TryParse(memberIdStr, out _))
        {
            Response.StatusCode = 400;
            await Response.WriteAsync("x-family-member-id cookie is required", cancellationToken);
            return;
        }

        Response.Headers["Content-Type"] = "text/event-stream";
        Response.Headers["Cache-Control"] = "no-cache";
        Response.Headers["Connection"] = "keep-alive";
        Response.Headers["X-Accel-Buffering"] = "no";

        var connectionId = _manager.AddConnection(Response);

        try
        {
            RecipeApi.Dto.ScheduleDays schedule;
            Guid? demoGeneration;
            await using (var lease = recovery is null ? null : await recovery.EnterAsync(RecoveryAccess.Read, cancellationToken))
            {
                schedule = await _scheduleRead.GetScheduleAsync(0);
                demoGeneration = demoMode.Enabled ? await DemoGenerationProtocol.CurrentAsync(db, cancellationToken) : null;
            }
            var connectedPayload = JsonSerializer.Serialize(
                new { type = "connected", schedule, connectionId, demoGeneration },
                new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
            var connectedMessage = $"event: connected\ndata: {connectedPayload}\n\n";
            await Response.WriteAsync(connectedMessage, cancellationToken);
            await Response.Body.FlushAsync(cancellationToken);

            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
            while (!cancellationToken.IsCancellationRequested)
            {
                await timer.WaitForNextTickAsync(cancellationToken);
                await Response.WriteAsync(": ping\n\n", cancellationToken);
                await Response.Body.FlushAsync(cancellationToken);
            }
        }
        catch (RecoveryBusyException ex)
        {
            Response.StatusCode = 503;
            Response.Headers.RetryAfter = "5";
            await Response.WriteAsJsonAsync(new { errorCode = "RECOVERY_BUSY", message = ex.Message }, cancellationToken);
        }
        catch (OperationCanceledException)
        {
        }
        finally
        {
            _manager.RemoveConnection(connectionId);
        }
    }
}
