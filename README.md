# Raman MBA Student Learning Portal (`study.ramanmbalpu.in`) — Stage 3

Complete full-stack Cloudflare Workers + D1 + R2 student portal with Admin CMS and interactive MCQ / Mock Test Engine.

## What's Included (Stages 1 + 2 + 3)
- **Public Portal (`public/index.html`)**:
  - Modern hero dashboard with live stats (Subjects, Units, Active Mock Tests, Announcements)
  - **Unit-wise MCQ Practice** (Subject & Unit 1–14 filters, instant feedback, explanations)
  - **Timed Mock Test Engine** (live countdown timer, negative marking calculation, question palette, mark-for-review, answer review, automatic score saving to D1)
  - Study Materials (R2 PDF downloads), Videos, Announcements (with R2 images), Blogs (with featured images), Resources, Founder Page (**Raman Nishad**), Contact/Feedback, and Light/Dark theme
- **Sidebar Admin Dashboard (`public/admin.html`)**: 11 full CMS sections (Overview, Study Materials, MCQ Manager, Mock Tests, Videos, Announcements, Blogs, Founder, Images, Website Settings, Admin Account)
- **Cloudflare Worker API (`src/worker.js`)** & **D1 Migrations (`migrations/0001..0003`)**

## Deployment
```bash
npm install
npm run db:migrate:prod
npm run db:seed:prod
npm run db:stage2:prod
npx wrangler secret put ADMIN_USERNAME
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npm run deploy
```
