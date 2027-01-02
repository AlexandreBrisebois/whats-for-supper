FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.11.2 /uv /uvx /bin/

WORKDIR /app

COPY pyproject.toml uv.lock openapi.yaml ./
COPY src ./src
COPY docs/cnf_fcen_all-files-data_2026/*.csv /app/data/cnf_2026/

RUN uv sync --frozen --no-dev --no-editable \
    && useradd --create-home --uid 10001 agent \
    && mkdir -p /data \
    && chown -R agent:agent /data /app

ENV PATH="/app/.venv/bin:${PATH}" \
    PYTHONUNBUFFERED="1" \
    DIETITIAN_DB_PATH="/data/dietitian.duckdb" \
    DIETITIAN_CNF_DIR="/app/data/cnf_2026" \
    WFS_AGENT_ID="dietitian.canadian-food-guide" \
    WFS_MCP_URL="http://api:9001/mcp"

VOLUME ["/data"]
EXPOSE 9105

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:9105/healthz', timeout=3)" || exit 1

USER agent

ENTRYPOINT ["dietitian-cfg"]
CMD ["serve"]
