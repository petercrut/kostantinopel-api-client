FROM node:20-alpine

LABEL org.opencontainers.image.title="Kostantinopel API Client" \
      org.opencontainers.image.description="SDK + CLI untuk REST API Kostantinopel"

WORKDIR /app

ENV NODE_ENV=production \
    KOSTANTINOPEL_BASE_URL=https://kostantinopelstagging-stagging-c1nxde-103bf4-202-150-129-246.sslip.io/api/v1

COPY package.json ./
COPY src ./src
COPY cli.js ./cli.js

RUN chmod +x cli.js

USER node

ENTRYPOINT ["node", "cli.js"]
CMD ["--help"]
