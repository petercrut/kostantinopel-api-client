FROM node:20-alpine

LABEL org.opencontainers.image.title="Kostantinopel API Client" \
      org.opencontainers.image.description="SDK + CLI untuk REST API Kostantinopel"

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3001 \
    HOST=0.0.0.0 \
    KOSTANTINOPEL_BASE_URL=https://kostantinopelstagging-stagging-c1nxde-103bf4-202-150-129-246.sslip.io/api/v1

COPY package.json ./
COPY src ./src
COPY cli.js ./cli.js

RUN chmod +x cli.js

USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["node", "cli.js"]
CMD ["serve"]
