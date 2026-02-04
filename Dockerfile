FROM node:20-bullseye-slim

WORKDIR /app

# Installation minimale pour Node.js (Git + Build Tools)
# Pas besoin de Chrome/Puppeteer pour Baileys standard
RUN apt-get update && apt-get install -y \
    git \
    python3 \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Copie des fichiers de dépendances
COPY package*.json ./

# Installation propre des dépendances
RUN npm install --production

# Copie du code source
COPY . .

# Dossier Auth critique pour la persistance
RUN mkdir -p auth_info_baileys && chmod 777 auth_info_baileys

EXPOSE 3000

CMD ["npm", "start"]
