namespace RecipeApi.Services;

public sealed class HostingValidationException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class HostingNotFoundException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class HostingConflictException(
    string code,
    string message,
    string? currentStatus = null,
    Guid? occasionId = null,
    string? occasionTitle = null) : Exception(message)
{
    public string Code { get; } = code;
    public string? CurrentStatus { get; } = currentStatus;
    public Guid? OccasionId { get; } = occasionId;
    public string? OccasionTitle { get; } = occasionTitle;
}

public sealed class HostingGoneException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class HostingForbiddenException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class HostingTooManyRequestsException(string code, string message, int retryAfterSeconds) : Exception(message)
{
    public string Code { get; } = code;
    public int RetryAfterSeconds { get; } = retryAfterSeconds;
}

public sealed class HostingSecretUnavailableException(string message) : Exception(message);
