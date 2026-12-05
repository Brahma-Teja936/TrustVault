# TrustVault

Secure confidential document-sharing platform built with **Flask 3**, **React + Vite + Tailwind CSS**, **MongoDB Atlas**, and **Amazon S3 (private bucket)**.

> Status: Phase 1 — Project Setup (in progress).

## Core Security Goals

- Server-side session authentication (`HttpOnly`, `SameSite`, `Secure` in production, CSRF-protected).
- Private Amazon S3 object storage with unpredictable random keys and authenticated backend streaming (never exposing S3 URLs).
- Centralized backend authorization engine (`VIEW` and `DOWNLOAD` permissions) enforced on every request.
- Immediate revocation enforced at the database layer so subsequent requests, old document IDs, and old URLs are denied immediately.
- Tamper-evident append-only audit log with a SHA-256 hash chain and independently signed checkpoints.

## Project Structure

```text
trustvault/
├── frontend/          # React + Vite + Tailwind CSS client
├── backend/           # Flask 3 modular monolith + Pytest suite
├── docs/              # Threat model (THREATS.md) & architecture docs
├── PROMPTS.md         # Chronological log of AI-assisted development
├── README.md
├── .env.example
└── .gitignore
```

## Local Setup (Preview)

Detailed setup, MongoDB Atlas configuration, Amazon S3 bucket policies, testing instructions, and deployment steps will be expanded as each phase is completed and verified.
