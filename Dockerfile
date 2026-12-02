FROM node:22-slim

WORKDIR /app

# Install production dependencies only (no Chromium/Puppeteer needed)
COPY package*.json ./
RUN npm ci --omit=dev

# Copy source code
COPY . .

# Run as non-root user for security
USER node

# Expose port
EXPOSE 8081

# Start the application
CMD ["node", "server.js"]
