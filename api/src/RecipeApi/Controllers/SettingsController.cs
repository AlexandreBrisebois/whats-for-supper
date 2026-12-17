using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/settings")]
public class SettingsController(SettingsService settingsService) : ControllerBase
{
    private readonly SettingsService _settingsService = settingsService;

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
