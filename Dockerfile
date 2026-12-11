# Public demo image (Hugging Face Spaces, Docker SDK). Local use does not need Docker: `npm start`.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chown=node:node . .
ENV LP_PUBLIC=1 \
    LP_HOST=0.0.0.0 \
    LP_PORT=7860 \
    LP_PYTHON=python3 \
    LP_MODEL_PROVIDER=proxy \
    LP_DATA_DIR=/tmp/localpilot-data
# LP_PROXY_URL and LP_PROXY_KEY come from the Space's secrets (never baked into the image).
USER node
EXPOSE 7860
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
