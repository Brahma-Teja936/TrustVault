# TrustVault Threat Model (`THREATS.md`)

> Synchronized root entrypoint for [docs/THREATS.md](file:///D:/TEJA/project/TRUSTVAULT/docs/THREATS.md) for hackathon evaluator visibility.

TrustVault is a confidential document-sharing platform built on Flask 3, React 19 + Vite 6 + Tailwind CSS v4, MongoDB Atlas, and **MongoDB GridFS (`fs.files` + `fs.chunks`)**.

See [docs/THREATS.md](file:///D:/TEJA/project/TRUSTVAULT/docs/THREATS.md) for the complete STRIDE threat matrix covering assets, trust boundaries, actors, G1–G5 mitigations, Upload/GridFS/CSRF/NoSQL/Spam/Super Admin controls, honest architectural limitations (previously downloaded copies, app-level append-only vs hash-chain vs external Ed25519 checkpoints vs privileged DB operators), and verified automated test evidence (**71/71 backend tests passed, 83% coverage; 17/17 frontend checks passed; 38/38 isolated penetration probe checks passed**; live Vercel/Render runtime **NOT TESTED** in offline audit).
