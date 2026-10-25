# Web cho QC chạy test. Image Playwright có sẵn Chromium, phải cùng phiên bản với @playwright/test.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV PORT=8080
EXPOSE 8080
CMD ["node", "web/server.mjs"]
