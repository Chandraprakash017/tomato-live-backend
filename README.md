
# Tomato Live – Order Dispatch & Live Tracking Backend

An asynchronous food delivery backend designed to handle order
management, rider dispatch, live tracking, secure payments and
AI-powered customer support.

Built as a Software Engineer (Backend) Round 2 assignment.

## Developer

- Name: Chandra Prakash
- GitHub: https://github.com/Chandraprakash017
- Repository: https://github.com/Chandraprakash017/tomato-live-backend

## Live Deployment

- Backend URL: Pending deployment
- Swagger Documentation: /docs/
- Health Check: /health

## Features

- JWT authentication and role-based authorization
- Customer, restaurant, rider and admin roles
- Idempotent order creation
- Validated order lifecycle transitions
- Redis GEO-based nearest rider discovery
- Rider heartbeat and offline detection
- BullMQ asynchronous dispatch processing
- Automatic offer expiration and reassignment
- Transaction-safe rider assignment
- Rider capacity management
- Server-Sent Events for live tracking
- Estimated delivery time calculation
- HMAC-SHA256 payment webhook verification
- Idempotent payment event processing
- Gemini AI support with function calling
- Operational delay classification
- Automated concurrency and integration tests
- Load simulator for 200 orders and 100 riders
- Swagger/OpenAPI documentation

## Technology Stack

| Component | Technology |
|---|---|
| Runtime | Node.js |
| Backend | Express.js |
| Database | MongoDB |
| ODM | Mongoose |
| Location Storage | Redis GEO |
| Job Queue | BullMQ |
| Authentication | JWT, bcryptjs |
| Validation | Zod |
| Live Tracking | Server-Sent Events |
| AI Support | Google Gemini |
| Testing | Jest |
| Documentation | Swagger/OpenAPI |
| Infrastructure | Docker Compose |

## Local Setup

### Prerequisites

- Node.js 22 or later
- npm
- Docker and Docker Compose
- Gemini API key for AI support

### 1. Clone the repository

```bash
git clone https://github.com/Chandraprakash017/tomato-live-backend.git
cd tomato-live-backend
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Configure the following variables in `.env`:

```env
PORT=5001
NODE_ENV=development
MONGO_URI=mongodb://127.0.0.1:27017/tomato_live?replicaSet=rs0&directConnection=true
REDIS_URL=redis://127.0.0.1:6379
JWT_SECRET=replace_with_secure_random_secret
JWT_EXPIRES_IN=7d
PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test
ENABLE_EVAL_ACTORS=true
DISPATCH_RADIUS_KM=5
OFFER_TIMEOUT_SECONDS=30
RIDER_OFFLINE_SECONDS=60
GEMINI_API_KEY=your_api_key
GEMINI_MODEL=gemini-2.5-flash
```

Generate a secure JWT secret:

```bash
openssl rand -hex 32
```

Never commit the actual `.env` file.

The payment webhook secret shown above is for assignment evaluation,
not production payment processing.

### 3. Start infrastructure

```bash
docker compose up -d
```

For a fresh MongoDB installation, initialize the replica set once:

```bash
docker exec tomato-mongodb mongosh --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"localhost:27017"}]})'
```

MongoDB replica set support is required for transactions.

Verify infrastructure:

```bash
docker exec tomato-mongodb mongosh --eval 'rs.status().myState'
docker exec tomato-redis redis-cli ping
```

### 4. Start backend

```bash
npm run dev
```

Production start command:

```bash
npm start
```

### 5. Access API documentation

- API: http://localhost:5001
- Swagger: http://localhost:5001/docs/
- Health: http://localhost:5001/health
- OpenAPI JSON: http://localhost:5001/openapi.json

## API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /health | Service health |
| POST | /api/auth/register | Customer registration |
| POST | /api/auth/login | User login |
| GET | /api/auth/me | Authenticated profile |
| POST | /api/orders | Create order |
| GET | /api/orders/:id | Order details |
| POST | /api/orders/:id/status | Update order status |
| GET | /api/orders/:id/track | Live SSE tracking |
| POST | /api/riders/:id/location | Update rider location |
| GET | /api/riders/:id/offers | List active offers |
| POST | /api/riders/:id/offers/:offerId/accept | Accept offer |
| POST | /api/payments/webhook | Signed payment webhook |
| POST | /api/support/ask | AI customer support |
| POST | /api/eval/actors | Generate evaluation actors |

## Evaluation Actors

Enable the evaluation endpoint using:

```env
ENABLE_EVAL_ACTORS=true
```

Example request:

```bash
curl -X POST http://localhost:5001/api/eval/actors \
-H "Content-Type: application/json" \
-d '{
  "riders": 3,
  "restaurants": 1,
  "customers": 2,
  "near": {
    "lat": 31.2536,
    "lng": 75.7054
  },
  "rider_capacity": 2
}'
```

The response contains actor IDs and JWT tokens.

Riders must send location updates before becoming eligible
for dispatch.

Disable evaluation mode outside controlled testing environments.

## Order Lifecycle

```mermaid
stateDiagram-v2
    [*] --> PLACED
    PLACED --> ACCEPTED: Payment verified
    ACCEPTED --> READY
    READY --> PICKED_UP
    PICKED_UP --> DELIVERED
    PLACED --> CANCELLED
    ACCEPTED --> CANCELLED
    DELIVERED --> [*]
    CANCELLED --> [*]
```

## Payment Webhook

The webhook expects an HMAC-SHA256 signature.

Signature format:

```text
X-Signature: t=<unix_timestamp>,v1=<hex_signature>
```

Signed payload:

```text
timestamp.rawRequestBody
```

Duplicate event IDs are handled idempotently.

Invalid signatures, expired timestamps and incorrect payment
amounts are rejected.

## Live Tracking

```bash
curl -N \
-H "Authorization: Bearer YOUR_CUSTOMER_TOKEN" \
-H "Accept: text/event-stream" \
http://localhost:5001/api/orders/ORDER_ID/track
```

The SSE stream provides order status, rider location,
distance and estimated delivery time.

The connection closes after delivery or cancellation.


### AI Support Verification

Model: Gemini 3.5 Flash-Lite

The AI support endpoint was tested locally on
25 December 2026.

- Order tracking question: HTTP 200
- Delay reason question: HTTP 200
- Delivery estimate question: HTTP 200
- Unauthorized request: HTTP 401
- Invalid order ID: HTTP 400
- Prompt injection attempt: factual response retained

All three grounded function-calling tools were exercised:

- get_order_details
- get_live_tracking
- get_delay_reason

The tested responses used verified order and tracking data
rather than fabricated delivery information.

The successful AI scenarios used a delivered order.
Active-order ETA and delay scenarios require further testing.


## Automated Testing

Start the backend before running integration tests.

```bash
npm test
```


### Verified Load Test Results

Tested locally on 25 December 2026.

| Metric | Result |
|---|---:|
| Requested orders | 200 |
| Moving riders | 100 |
| Restaurants | 10 |
| Created orders | 200 |
| Paid orders | 200 |
| Ready orders | 200 |
| Assigned orders | 200 |
| Assignment success rate | 100% |
| Location updates | 300 |
| Average dispatch latency | 6,830 ms |
| P95 dispatch latency | 8,168 ms |
| Duplicate assignments | 0 |
| Capacity violations | 0 |
| Capacity mismatches | 0 |
| Request errors | 0 |
| Total execution time | 15.16 seconds |

### Dispatch Optimization

The initial 10-order simulation achieved an 80% assignment
success rate with an average dispatch latency of 51,186 ms.

After introducing transactional pending-offer capacity
checks and geographically isolating the simulation:

- Assignment success improved from 80% to 100%.
- Average dispatch latency decreased to 3,577 ms.
- Observed average latency reduction was approximately 93%.
- No duplicate assignments or capacity violations occurred.

The optimization accounts for both active orders and
unexpired pending offers when selecting riders.

These are local benchmark results, not production-scale
performance guarantees. The simulator measures dispatch
and assignment rather than complete delivery throughput.


### AI Support Testing

```bash
node scripts/test-support.js
```

Runtime verification results: pending.

## Load Simulator

Run a small smoke test:

```bash
SIM_ORDERS=10 SIM_RIDERS=5 npm run simulate
```

Run the full simulation:

```bash
npm run simulate
```

Default configuration:

- 200 orders
- 100 moving riders
- 10 restaurants
- Rider capacity of 2
- Location update interval of approximately 5 seconds

Reported metrics:

- Assignment success rate
- Average dispatch latency
- P95 dispatch latency
- Duplicate assignments
- Rider capacity violations
- Capacity counter mismatches
- Location updates
- Request errors

Verified load test results: pending.

Run simulations only against a development or dedicated
evaluation environment.

## Security

- Password hashing using bcrypt
- JWT-based authentication
- Role-based authorization
- Order ownership validation
- Request validation using Zod
- HMAC payment signature verification
- Payment replay protection
- AI support rate limiting
- Environment-based secret management

## Known Limitations

- ETA uses approximate geographic distance rather than
  live traffic or road routing.
- AI support depends on external Gemini availability.
- Order prices are supplied by the customer request.
  Production pricing must use a trusted restaurant menu.
- Dispatch recovery uses periodic database polling.
- SSE currently uses a Redis subscriber per connection.
- Support rate limiting is local to each server instance.
- Payment refunds and reconciliation are outside current scope.
- A rider is not offered the same order again after expiration.
- Production-scale throughput has not yet been established.

## Architecture

See [ARCHITECTURE.md](./ARCHITECTURE.md) for detailed
system design, concurrency guarantees and trade-offs.



### Production AI Verification

Verified on 25 December 2026 against the deployed
Render backend using Gemini 3.5 Flash-Lite.

- Active order tracking: PASSED
- Delay reason classification: PASSED
- Unknown ETA handling: PASSED
- Prompt injection test: PASSED
- All three function-calling tools: VERIFIED
- Test order cleanup: PASSED

The AI correctly identified an accepted and paid order
without an assigned rider, classified the possible delay
as RIDER_UNAVAILABLE, and avoided fabricating an ETA.

Run the production AI verification:

```bash
TEST_BASE_URL=https://tomato-live-backend-z20d.onrender.com \
node scripts/test-production-ai.js
```

## Production Regression Testing

Verified on 26 December 2026 against the deployed
Render backend, MongoDB Atlas and hosted Redis.

| Test Suite | Result |
|------------|--------|
| Concurrency | 6/6 Passed |
| Offer Expiry and Reassignment | 1/1 Passed |
| SSE Live Tracking | 1/1 Passed |
| Total | 8/8 Passed |

- Test suites: 3/3 passed
- Success rate: 100%
- Total execution time: 140.158 seconds

### Verified Guarantees

- 20 concurrent order requests create one unique order.
- 20 duplicate payment events create one payment record.
- 20 concurrent offer accepts produce one assignment.
- Pending and active rider capacity limits are respected.
- Expired offers are rejected and reassigned.
- Unauthorized order access is rejected.
- Live rider movement and order status updates are
  delivered through Server-Sent Events.

### AI Support Verification

Gemini function calling was successfully verified
against the deployed backend.

The initial production AI test passed all four scenarios.
A subsequent retest passed three normal support questions,
while the fourth request returned an intermittent provider
API error (HTTP 503 from the application).

The application returns a controlled error rather than
fabricating order information when AI is unavailable.
