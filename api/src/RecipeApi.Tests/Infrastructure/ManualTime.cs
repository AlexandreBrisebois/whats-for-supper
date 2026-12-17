namespace RecipeApi.Tests.Infrastructure;

internal sealed class ManualTime : TimeProvider
{
    private readonly object _gate = new();
    private readonly List<Timer> _timers = [];
    private TimeSpan _now;

    public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
    {
        lock (_gate)
        {
            var timer = new Timer(this, () => callback(state), dueTime, _now + dueTime);
            _timers.Add(timer);
            return timer;
        }
    }

    public async Task<TimeSpan[]> WaitForTimersAsync(int count)
    {
        for (var attempt = 0; attempt < 1000; attempt++)
        {
            lock (_gate)
                if (_timers.Count == count) return [.. _timers.Select(x => x.Delay).Order()];
            await Task.Delay(10);
        }
        lock (_gate) throw new TimeoutException($"Expected {count} timers but found {_timers.Count}.");
    }

    public void Advance(TimeSpan by)
    {
        Timer[] due;
        lock (_gate)
        {
            _now += by;
            due = [.. _timers.Where(x => x.Due <= _now).OrderBy(x => x.Due)];
            _timers.RemoveAll(due.Contains);
        }
        foreach (var timer in due) timer.Fire();
    }

    private sealed class Timer(ManualTime owner, Action fire, TimeSpan delay, TimeSpan due) : ITimer
    {
        public TimeSpan Delay => delay;
        public TimeSpan Due => due;
        public void Fire() => fire();
        public bool Change(TimeSpan dueTime, TimeSpan period) => throw new NotSupportedException();

        public void Dispose()
        {
            lock (owner._gate) owner._timers.Remove(this);
        }

        public ValueTask DisposeAsync()
        {
            Dispose();
            return ValueTask.CompletedTask;
        }
    }
}
