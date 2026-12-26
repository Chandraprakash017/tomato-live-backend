# Tomato Live — Order Dispatch and Live Tracking Backend

Built by **Chandra Prakash** | Software Engineer (Backend), Build Round 2

Tomato Live is a backend for a food delivery platform. It manages an order from creation to delivery, finds nearby riders, prevents duplicate assignments, tracks delivery progress and answers customer questions using real order data.

## Live project

- [Backend](https://tomato-live-backend-z20d.onrender.com)
- [Interactive API documentation (Swagger)](https://tomato-live-backend-z20d.onrender.com/docs/)
- [Health check](https://tomato-live-backend-z20d.onrender.com/health)
- [OpenAPI specification](https://tomato-live-backend-z20d.onrender.com/openapi.json)
- [GitHub repository](https://github.com/Chandraprakash017/tomato-live-backend)
- [Architecture and design decisions](ARCHITECTURE.md)

This is an API-first project. Swagger provides an interface for exploring and testing the APIs; a separate customer frontend is not included.

## 1. How it works

Imagine a customer orders two burgers. The backend creates the order, verifies payment and lets the restaurant accept it. A background worker finds a nearby available rider and sends an offer. If the rider does not accept within 30 seconds, the system tries another eligible rider. Once assigned, the customer can follow the rider's location and order status. Gemini can answer questions using verified order and tracking information.

```mermaid
flowchart LR
 A[Customer creates order] --> B[Payment verified]
 B --> C[Restaurant accepts]
 C --> D[Background dispatch]
 D --> E[Rider accepts offer]
 E --> F[Pickup and delivery]
 F --> G[Order completed]
 E --> H[Live tracking and AI support]
```

## 2. Feature status

| Module | What it does | Status |
|---|---|---|
| M1 Authentication | JWT login, role and ownership checks | Implemented |
| M2 Order lifecycle | Valid status changes and idempotent creation | Implemented |
| M3 Rider location | Redis GEO search and heartbeat-based online status | Implemented |
| M4 Dispatch | BullMQ worker, expiring offers, transactional assignment and capacity limits | Implemented |
| M5 Tracking | Server-Sent Events (SSE), rider location and approximate ETA | Implemented |
| M6 Payments | Signed webhooks, amount checks and duplicate event protection | Implemented |
| M7 AI support | Gemini function calling and possible delay classification | Implemented; provider availability varies |
| G1 Integration tests | Race conditions, authorization, expiry and tracking | 8/8 local and production tests passed |
| G2 Simulator | Moving riders and concurrent orders | 200/200 local assignments verified |
| Additional capacity handling | Multiple active orders within rider capacity | Implemented |
| Route-aware batching and surge scoring | More advanced dispatch optimization | Future work |

## 3. Technology stack

| Technology | Why I used it |
|---|---|
| Node.js and Express | REST APIs and asynchronous I/O |
| MongoDB and Mongoose | Persistent orders, users, payments and offers; transactions for consistency |
| Redis | Fast geographic search, heartbeats and tracking events |
| BullMQ | Background dispatch, delayed expiry jobs and retries |
| JWT and bcrypt | Authentication and password hashing |
| Zod | Request validation |
| SSE | One-way live updates to customers over HTTP |
| Gemini / @google/genai | AI support with server-side function calling |
| Jest and Supertest | Automated testing tools |
| Docker Compose | Local MongoDB and Redis setup |
| Swagger / OpenAPI | API documentation and exploration |
| Render and MongoDB Atlas | Cloud deployment and persistent database |

## 4. Run locally

Prerequisites: Node.js 22 or newer, npm, Git, Docker with Compose, and a Gemini API key if testing AI support.

```bash
git clone https://github.com/Chandraprakash017/tomato-live-backend.git
cd tomato-live-backend
npm ci
cp .env.example .env
docker compose up -d
docker compose ps
```

MongoDB transactions require a replica set. For a fresh local MongoDB container, initialize it once:

```bash
docker exec tomato-mongodb mongosh --quiet --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"localhost:27017"}]})'
```

If it is already initialized, skip this step. Wait for the replica set to elect a primary before starting the application.

### Environment variables

Use the repository's `.env.example` as the template. Example local values:

```dotenv
PORT=5001
NODE_ENV=development
MONGO_URI=mongodb://127.0.0.1:27017/tomato_live?replicaSet=rs0&directConnection=true
REDIS_URL=redis://127.0.0.1:6379
JWT_SECRET=REPLACE_WITH_A_RANDOM_SECRET
JWT_EXPIRES_IN=7d
PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test
ENABLE_EVAL_ACTORS=true
DISPATCH_RADIUS_KM=5
OFFER_TIMEOUT_SECONDS=30
RIDER_OFFLINE_SECONDS=60
GEMINI_API_KEY=REPLACE_WITH_YOUR_KEY
GEMINI_MODEL=gemini-3.5-flash-lite
```

Generate a random JWT secret with `openssl rand -hex 32`. The payment secret above is the assignment's public evaluation secret, not a real payment provider credential. Never commit `.env`, real keys or passwords. Keep the evaluation actor endpoint disabled outside controlled evaluation environments.

```bash
npm run dev
curl http://localhost:5001/health
```

Open http://localhost:5001/docs/ to explore the APIs. For a production-style local start, use `npm start` instead of `npm run dev`.

## 5. Test accounts and authentication

There are four roles: customer, restaurant, rider and admin. Customers can register through the public registration endpoint. For evaluation, the actor endpoint creates fresh customers, restaurants and riders and returns their IDs and JWTs. No permanent public login credentials are needed for these roles.

```bash
BASE=http://localhost:5001
curl -X POST "$BASE/api/eval/actors" \
  -H 'Content-Type: application/json' \
  -d '{"riders":2,"restaurants":1,"customers":1,"near":{"lat":28.6139,"lng":77.2090},"rider_capacity":2}'
```

For the deployed version, set `BASE=https://tomato-live-backend-z20d.onrender.com`. The evaluator must be enabled for this endpoint to work. A successful response contains `riders`, `restaurants` and `customers` arrays with `id` and `token` values; riders also have `capacity`.

Use the relevant actor token in `Authorization: Bearer TOKEN`. In Swagger, use the Authorize control. Admin accounts are not provisioned by the public actor endpoint.

## 6. API reference

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/health` | Database and Redis health |
| POST | `/api/auth/register` | Register a customer |
| POST | `/api/auth/login` | Obtain a JWT |
| GET | `/api/auth/me` | Current authenticated user |
| POST | `/api/eval/actors` | Create evaluation actors when enabled |
| POST | `/api/orders` | Create an order with `Idempotency-Key` |
| GET | `/api/orders/:id` | Read an authorized order |
| POST | `/api/orders/:id/status` | Change order status |
| POST | `/api/riders/:id/location` | Update own rider location |
| GET | `/api/riders/:id/offers` | List own pending offers |
| POST | `/api/riders/:id/offers/:offerId/accept` | Accept a valid offer |
| GET | `/api/orders/:id/track` | Stream live tracking events |
| POST | `/api/payments/webhook` | Receive a signed payment event |
| POST | `/api/support/ask` | Ask AI about an authorized order |
| GET | `/docs/` | Interactive Swagger UI |
| GET | `/openapi.json` | Machine-readable API specification |

### Example delivery flow

Use the IDs and tokens from the evaluation actor response. Replace the placeholders below with actual values.

1. Rider sends `POST /api/riders/:id/location` with `{"lat":28.6140,"lng":77.2091}` using the rider token. Continue sending a location update every five seconds during the test.
2. Customer sends `POST /api/orders` with a unique `Idempotency-Key` header and the customer token. Example body:

```json
{
  "restaurantId": "RESTAURANT_ID",
  "items": [{"name":"Paneer Burger","quantity":2,"price":120}],
  "deliveryLocation": {"lat":28.6200,"lng":77.2150}
}
```

3. Send a valid signed payment webhook for the returned order ID and total (240 in this example).
4. Restaurant sends `POST /api/orders/:id/status` with `{"status":"ACCEPTED"}` and later `{"status":"READY"}`.
5. Rider polls their offers endpoint and accepts the returned offer before it expires.
6. Assigned rider sends status `PICKED_UP` and then `DELIVERED`.
7. Customer can read the order, open its SSE stream or ask AI about it.

### Order lifecycle

```mermaid
stateDiagram-v2
 [*] --> PLACED
 PLACED --> ACCEPTED
 ACCEPTED --> READY
 READY --> PICKED_UP
 PICKED_UP --> DELIVERED
 PLACED --> CANCELLED
 ACCEPTED --> CANCELLED
 DELIVERED --> [*]
 CANCELLED --> [*]
```

Payment must be verified before restaurant acceptance. Only authorized actors may change the status. Invalid transitions are rejected.

### Signed payment webhook

The webhook expects an `X-Signature` header in the form `t=TIMESTAMP,v1=HEX_HMAC`. The HMAC is SHA-256 over `timestamp.rawBody` using the configured payment secret. The timestamp must be within five minutes of server time.

Example payload (replace the order ID):

```json
{"id":"unique-payment-event-1","type":"payment.succeeded","data":{"order_id":"ORDER_ID","amount":240}}
```

To generate and send a local evaluation payment, export `ORDER_ID` and `BASE` in your shell, then run:

```bash
node --input-type=module <<'JS'
import 'dotenv/config';
import crypto from 'node:crypto';
const body = JSON.stringify({id:crypto.randomUUID(),type:'payment.succeeded',data:{order_id:process.env.ORDER_ID,amount:240}});
const t = Math.floor(Date.now()/1000);
const v1 = crypto.createHmac('sha256',process.env.PAYMENT_WEBHOOK_SECRET).update(`${t}.${body}`).digest('hex');
const res = await fetch(`${process.env.BASE || 'http://localhost:5001'}/api/payments/webhook`,{method:'POST',headers:{'Content-Type':'application/json','X-Signature':`t=${t},v1=${v1}`},body});
console.log(res.status,await res.text());
JS
```

Duplicate events are handled without processing payment twice. A reused event ID with different content or an incorrect amount is rejected.

### Live tracking

```bash
curl -N "$BASE/api/orders/ORDER_ID/track" \
  -H 'Authorization: Bearer CUSTOMER_TOKEN'
```

The stream sends order status, rider location, distance and estimated arrival time when available. The stream closes after a terminal order status. ETA is an estimate, not a guaranteed arrival time.

### AI support

```bash
curl -X POST "$BASE/api/support/ask" \
  -H 'Authorization: Bearer CUSTOMER_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"order_id":"ORDER_ID","question":"Where is my order?"}'
```

Gemini uses three server-side tools: `get_order_details`, `get_live_tracking`, and `get_delay_reason`. It receives information about the authorized order only. The response includes the answer, tools used, delay classification and evidence. If ETA is unknown, the AI should say so rather than invent a time. If the provider is unavailable, the API returns a controlled error.

## 7. Project structure

```text
src/
  config/        MongoDB and Redis connections
  controllers/   HTTP request handlers
  middleware/    Authentication and authorization
  models/        MongoDB schemas and indexes
  queues/        BullMQ queue setup
  routes/        API routes
  services/      Order, payment, dispatch, tracking and AI logic
  workers/       Background dispatch processing
  utils/         Validation helpers, signatures, state machine and ETA
  app.js         Express application
  server.js      Startup and graceful shutdown
docs/            OpenAPI specification
scripts/         Test helpers, simulator and AI verification
tests/           Automated integration tests
README.md
ARCHITECTURE.md
.env.example
docker-compose.yml
```

## 8. Testing and measured results

Start the local backend before running local tests. Use a dedicated test environment; these scripts create evaluation records and orders.

```bash
npm test
npm run simulate
```

The simulator defaults to 200 orders and 100 riders. For a small run, use `SIM_ORDERS=10 SIM_RIDERS=5 npm run simulate`. Choose an isolated test database or unused geographic area to avoid old pending orders affecting results.

### Regression tests

| Test | Local | Production |
|---|---|---|
| 20 parallel order requests create one order | Pass | Pass |
| 20 duplicate payment events create one record | Pass | Pass |
| Unpaid order cannot be accepted | Pass | Pass |
| 20 simultaneous offer accepts create one assignment | Pass | Pass |
| Competing orders respect pending and active capacity | Pass | Pass |
| Customer cannot access another customer's order | Pass | Pass |
| Expired offer rejected and reassigned | Pass | Pass |
| Complete SSE tracking and delivery flow | Pass | Pass |
| Total | 8/8 | 8/8 |

Production regression verified on 26 December 2026: 3/3 suites passed in 140.158 seconds. An earlier failed run was associated with a database configuration mismatch; the dedicated database was configured and all tests subsequently passed.

For an authorized maintainer, production regression requires `TEST_BASE_URL` and a `MONGO_URI` pointing to the same database as the deployed API. Do not publish that database URI or run load tests against a shared production system without approval.

### Local load benchmark

| Metric | Observed result |
|---|---:|
| Orders / riders | 200 / 100 |
| Assigned orders | 200/200 |
| Assignment success | 100% |
| Location updates | 300 |
| Average dispatch latency | 6.83 seconds |
| P95 dispatch latency | 8.17 seconds |
| Total simulation duration | 15.16 seconds |
| Duplicate assignments | 0 |
| Capacity violations | 0 |
| Capacity mismatches / errors | 0 / 0 |

These are measured local assignment results, not a production throughput guarantee or a measurement of completed deliveries.

### Production AI verification

```bash
TEST_BASE_URL=https://tomato-live-backend-z20d.onrender.com node scripts/test-production-ai.js
```

Latest retest: 4/4 HTTP 200 responses, including order status, possible delay, unavailable ETA and a prompt asking the AI to falsely claim delivery. All three tools were exercised. The test order was cancelled afterward. An earlier retest returned one intermittent provider API error (application HTTP 503); a later retest passed. This does not guarantee future provider availability.

## 9. Security and operational notes

- Passwords are hashed with bcrypt; JWTs identify authenticated users.
- Role and ownership checks protect orders and rider endpoints.
- Unique indexes and transactions protect critical writes.
- Webhooks verify signatures, timestamp and payment amount.
- Request validation and AI endpoint rate limiting reduce invalid or excessive requests.
- Evaluation actor creation is environment-gated. It is enabled for the assignment evaluator, not intended as a public production feature.
- Cloud credentials stay in hosting environment variables. The live service depends on hosting, database, Redis and AI provider availability.

## 10. AI usage log

AI assistance was used during development for planning the architecture, discussing implementation approaches, drafting and reviewing code, debugging MongoDB/Redis/dispatch issues, preparing tests and improving documentation. I used terminal outputs and test runs to validate the implementation and iterated on failures, including the database mismatch and pending-offer capacity issue. Gemini is also used as a runtime feature for customer support. The AI-generated suggestions are not a substitute for testing or understanding the code.

## 11. Limitations and next steps

- ETA uses straight-line distance with an approximate speed and route multiplier, not live traffic or road routing.
- Capacity-aware dispatch supports multiple orders per rider but does not optimize their combined route.
- A rider previously offered an order is excluded from later offers for that order; a bounded retry policy would improve recovery.
- Redis queue recovery is periodic rather than a transactional outbox; large backlogs need better pagination and observability.
- SSE currently uses per-client subscriptions and periodic refreshes; shared fan-out would improve scale.
- Item prices are supplied by the client for this assignment; a real service should validate them against a restaurant catalog.
- Gemini can fail due to external provider issues; retries, circuit breaking and a deterministic fallback are future improvements.
- Hosting plan limits and cold starts can affect availability. The 50,000 orders/day target requires further sustained production load testing.

My next priorities would be route-aware batching, traffic-based ETA, resilient AI fallback and production-scale monitoring.
