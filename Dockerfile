FROM node:20-bullseye-slim

# Installation des dépendances système nécessaires pour Chrome/Puppeteer (si besoin) et autres outils
RUN apt-get update && apt-get install -y \
    chromium \
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    librandr2 \
    libgbm1 \
    libasound2 \
    git \
    python3 \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Création du dossier de travail
WORKDIR /app

# Copie des fichiers de dépendances
COPY package*.json ./

# Installation des dépendances Node.js
RUN npm install --production

# Copie du reste du code source
COPY . .

# Création du dossier d'authentification pour éviter les erreurs de permission
RUN mkdir -p auth_info_baileys && chmod 777 auth_info_baileys

# Exposition du port
EXPOSE 3000

# Commande de démarrage
CMD ["npm", "start"]
