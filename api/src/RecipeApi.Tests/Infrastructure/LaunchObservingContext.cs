using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Tests.Infrastructure;

/// <summary>
/// Runs <see cref="AfterLaunchSave"/> once the save that added a workflow instance is durable:
/// immediately when there is no explicit transaction, otherwise after it commits.
/// </summary>
internal sealed class LaunchObservingContext(DbContextOptions<RecipeDbContext> options) : RecipeDbContext(options)
{
    private Func<Task>? _awaitingCommit;

    public Func<Task>? AfterLaunchSave { get; set; }

    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        base.OnConfiguring(optionsBuilder);
        optionsBuilder.AddInterceptors(new CommitObserver());
    }

    public override async Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        var launch = ChangeTracker.Entries<WorkflowInstance>().Any(x => x.State == EntityState.Added);
        var count = await base.SaveChangesAsync(cancellationToken);
        if (launch && AfterLaunchSave is { } callback)
        {
            AfterLaunchSave = null;
            if (Database.CurrentTransaction is null) await callback();
            else _awaitingCommit = callback;
        }
        return count;
    }

    private sealed class CommitObserver : DbTransactionInterceptor
    {
        public override async Task TransactionCommittedAsync(
            DbTransaction transaction, TransactionEndEventData eventData, CancellationToken cancellationToken = default)
        {
            if (eventData.Context is LaunchObservingContext { _awaitingCommit: { } callback } context)
            {
                context._awaitingCommit = null;
                await callback();
            }
        }
    }
}
