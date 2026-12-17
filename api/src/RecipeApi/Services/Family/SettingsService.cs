using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public class SettingsService(IClock clock, RecipeDbContext dbContext, ILogger<SettingsService> logger)
{
    public const string AisleOrderKey = "aisle_order";
    public const string CapturePaceKey = "capture_pace";
    public const string QuickVotesKey = "quick_votes";
    public const string FoodVocabularyMembershipKey = "food_vocabulary_publication";
    private readonly RecipeDbContext _dbContext = dbContext;
    private readonly ILogger<SettingsService> _logger = logger;

    public async Task<FamilySetting?> GetSettingAsync(string key)
    {
        return await _dbContext.FamilySettings
            .FirstOrDefaultAsync(s => s.Key == key);
    }

    public async Task<FamilySetting> UpsertSettingAsync(string key, JsonElement value)
    {
        if (key == SupperServingsService.DefaultKey) throw new ArgumentException("Use the typed supper servings operation.");
        if (key == FoodVocabularyMembershipKey) throw new ArgumentException("Use the reviewed vocabulary publication owner.");
        if (key == CapturePaceKey) throw new ArgumentException("Use the typed capture pace operation.");
        return await SaveSettingAsync(key, value);
    }

    public Task<string> GetCapturePaceAsync(CancellationToken ct = default) => CapturePace.ReadHouseholdAsync(_dbContext, ct);

    public async Task<string> SetCapturePaceAsync(string pace)
    {
        if (!CapturePace.IsValid(pace)) throw new ArgumentException("Capture pace must be fast or economy.", nameof(pace));
        await SaveSettingAsync(CapturePaceKey, JsonSerializer.SerializeToElement(new { pace }));
        return pace;
    }

    private async Task<FamilySetting> SaveSettingAsync(string key, JsonElement value)
    {
        var existing = await _dbContext.FamilySettings
            .FirstOrDefaultAsync(s => s.Key == key);

        if (existing is null)
        {
            existing = new FamilySetting
            {
                Id = Guid.NewGuid(),
                Key = key,
                Value = value,
                UpdatedAt = clock.UtcNow,
            };
            _dbContext.FamilySettings.Add(existing);
            _logger.LogInformation("Created new setting: {Key}", key);
        }
        else
        {
            existing.Value = value;
            existing.UpdatedAt = clock.UtcNow;
            _logger.LogInformation("Updated setting: {Key}", key);
        }

        await _dbContext.SaveChangesAsync();
        return existing;
    }

    public Task<RecipeDto> SynthesizeRecipeAsync(string description)
    {
        _logger.LogInformation("SynthesizeRecipeAsync stub called with description: {Description}", description);

        var placeholder = new RecipeDto
        {
            Id = Guid.NewGuid(),
            Name = $"GOTO: {description}",
            Description = description,
            ImageUrl = null,
            TotalTime = null,
            Rating = 0,
            IsVegetarian = null,
            AddedBy = null,
            Ingredients = [],
            RecipeInstructions = null,
            CreatedAt = clock.UtcNow,
            SourceType = "synthesized",
            CanReimport = false,
            ImageCount = 0
        };

        return Task.FromResult(placeholder);
    }
}
