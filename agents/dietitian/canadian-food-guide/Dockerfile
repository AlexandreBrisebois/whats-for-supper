FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.11.2 /uv /uvx /bin/

WORKDIR /app

COPY pyproject.toml uv.lock ./
COPY src ./src

RUN uv sync --frozen --no-dev --no-editable \
    && useradd --create-home --uid 10001 agent \
    && mkdir -p /data \
    && chown -R agent:agent /data /app

ENV PATH="/app/.venv/bin:${PATH}" \
    DIETITIAN_DB_PATH="/data/dietitian.duckdb" \
    WFS_AGENT_ID="dietitian.canadian-food-guide" \
    WFS_MCP_URL="http://api:9001/mcp"

VOLUME ["/data"]

USER agent

ENTRYPOINT ["dietitian-cfg"]
CMD ["hello"]
