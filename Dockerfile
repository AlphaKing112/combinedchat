FROM node:22-slim

WORKDIR /app
RUN chown node:node /app

# Run as non-root user for security
USER node

# Install production dependencies only (no Chromium/Puppeteer needed)
COPY --chown=node:node package*.json ./
RUN npm ci --omit=dev

# Copy source code
COPY --chown=node:node . .

# Expose port
EXPOSE 8081

# Start the application
CMD ["node", "server.js"]
