using RecipeApi.Models;

namespace RecipeApi.Services.Management;

/// <summary>
/// Coordinates full household backup and restore across core database tables,
/// recipe files, calendar events, supper servings, and aggregate interest artifacts.
/// </summary>
public sealed class ManagementBackupRestoreCoordinator
{
    private readonly ManagementBackupService _backup;
    private readonly ManagementRestoreService _restore;
    private readonly ManagementInterestBackupService _interestBackup;
    private readonly ManagementSupperServingsBackupService _supperServingsBackup;

    internal ManagementBackupRestoreCoordinator(
        ManagementBackupService backup,
        ManagementRestoreService restore,
        ManagementInterestBackupService interestBackup,
        ManagementSupperServingsBackupService supperServingsBackup)
    {
        _backup = backup;
        _restore = restore;
        _interestBackup = interestBackup;
        _supperServingsBackup = supperServingsBackup;
    }

    public Task<object> BackupAsync() =>
        _backup.BackupAsync(_supperServingsBackup.ExportSupperServingsAsync, _interestBackup.ExportInterestAsync);

    public async Task<SeedResult> RestoreAsync(CancellationToken ct = default)
    {
        SupperServingsBackup? servingBackup = null;
        return await _restore.RestoreAsync(
            async token => { servingBackup = await _supperServingsBackup.ReadSupperServingsAsync(token); },
            token => _supperServingsBackup.RestoreSupperServingsAsync(servingBackup, token),
            _interestBackup.RestoreInterestAsync,
            ManagementCalendarBackupReader.ReadCalendarEventsAsync,
            ct);
    }
}
