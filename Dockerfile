FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY backend ./backend
COPY frontend/package.json ./frontend/package.json
RUN npm --prefix frontend install

COPY frontend ./frontend
RUN npm --prefix frontend run build

ENV PORT=3001
ENV HOST=0.0.0.0
EXPOSE 3001

CMD ["node", "backend/src/server.js"]
