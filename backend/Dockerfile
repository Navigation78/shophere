# Small Node image keeps the final image lightweight
FROM node:20-alpine

WORKDIR /app

# Copy dependency files first so Docker caches the install layer
COPY package*.json ./
RUN npm install --omit=dev

# Then copy the source code
COPY src ./src

# Run as the non-root user that ships with the Node image
USER node

EXPOSE 3000
CMD ["npm", "start"]

