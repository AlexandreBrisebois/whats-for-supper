using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Management;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/settings")]
public class SettingsController(
    SettingsService settingsService,
    IAiCapabilityService aiCapability,
    RecipeEnrichmentService enrichment) : ControllerBase
{
    private readonly SettingsService _settingsService = settingsService;

    [HttpGet("ai-status")]
    public IActionResult GetAiStatus() =>
        Ok(new { data = ToDto() });

    [HttpPost("ai-status/check")]
    [DemoAiAction]
    public async Task<IActionResult> CheckAiStatus(CancellationToken ct)
    {
        await aiCapability.CheckAgainAsync(ct);
        return Ok(new { data = ToDto() });
    }

    [HttpPost("ai-status/fill-unfinished")]
    [DemoAiAction]
    public async Task<IActionResult> FillUnfinishedRecipes(CancellationToken ct)
    {
        var result = await enrichment.EnrichAsync(new RecipeEnrichmentRequest(), ct);
        return Accepted(new { data = new AiUnfinishedFillResponseDto { QueuedCount = result.QueuedCount } });
    }

    private AiCapabilityStatusDto ToDto() => new()
    {
        AiStatus = AiCapabilityService.ToApiStatus(aiCapability.Status),
        AiPausedReason = AiCapabilityService.ToApiPausedReason(aiCapability.PausedReason),
        CheckedAt = aiCapability.CheckedAt
    };

    [HttpGet("capture-pace")]
    public async Task<IActionResult> GetCapturePace(CancellationToken ct) =>
        Ok(new { data = new CapturePaceDto { Pace = await _settingsService.GetCapturePaceAsync(ct) } });

    [HttpPut("capture-pace")]
    public async Task<IActionResult> UpdateCapturePace([FromBody] UpdateCapturePaceRequest request) =>
        Ok(new { data = new CapturePaceDto { Pace = await _settingsService.SetCapturePaceAsync(request.Pace) } });

    [HttpGet("{key}")]
    public async Task<IActionResult> GetSetting([FromRoute] string key)
    {
        var setting = await _settingsService.GetSettingAsync(key);
        if (setting is null)
            return NotFound();

        return Ok(new { data = new SettingsDto(setting.Key, setting.Value) });
    }

    [HttpPost("{key}")]
    public async Task<IActionResult> UpsertSetting([FromRoute] string key, [FromBody] JsonElement body)
    {
        if (key == SupperServingsService.DefaultKey)
            return BadRequest(new { message = "Use PUT /api/schedule/servings to save usual portions with its captured version." });
        if (key == SettingsService.FoodVocabularyMembershipKey)
            return BadRequest(new { message = "Use the reviewed vocabulary publication owner." });
        if (key == SettingsService.CapturePaceKey)
            return BadRequest(new { message = "Use PUT /api/settings/capture-pace to save the household capture speed." });
        var value = body.ValueKind == JsonValueKind.Object && body.TryGetProperty("value", out var v) ? v : body;

        var saved = await _settingsService.UpsertSettingAsync(key, value);
        return Ok(new { data = new SettingsDto(saved.Key, saved.Value) });
    }
}
