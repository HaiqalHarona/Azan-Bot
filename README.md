# Azan-Bot

Azan (Call To Prayer) Discord Bot (`discord.js` v14 ESM) designed for Singapore (MUIS) prayer timings, structured for longevity and future **Model Context Protocol (MCP)** integration with other AI Discord bots.

> **Current Status:** Barebones project setup & folder structure (`v1.0` skeleton).

## Developer Documentation

- [Architecture & Project Structure](docs/architecture.md)
- [Bot Control Flow & Scheduling](docs/control-flow.md)
- [Bot Commands Reference](docs/commands.md)
- [Data & Security Standards](docs/security.md)
- [Branching Strategy & CI Pipeline](docs/branching-and-ci.md)
- [Testing & Verification Reference](docs/testing.md)
- [Scripts, Database & Member Migration](docs/scripts-and-db.md)
- [Docker & Portainer Deployment Guide](docs/docker-portainer.md)
- [Future MCP Integration Roadmap](docs/mcp-roadmap.md)

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your Discord credentials locally (never commit `.env`).
3. Deploy slash commands to your dev server:
   ```bash
   npm run deploy
   ```
4. Start the bot:
   ```bash
   npm start
   ```
5. Or run in watch mode (auto-restarts on file changes):
   ```bash
   npm run dev
   ```
