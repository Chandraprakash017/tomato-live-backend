
# Tomato Live – System Architecture

## 1. System Overview

Tomato Live is a modular monolithic backend with
asynchronous background dispatch processing.

The design targets a food delivery platform handling
approximately 50,000 orders per day in a city.

This is a design target, not a verified production benchmark.

## 2. High-Level Architecture

```mermaid
flowchart TD
    C[Customer]
    R[Restaurant]
    D[Rider]
    P[Payment Provider]

    API[Express REST API]
    AUTH[JWT Authentication and Validation]
    OS[Order Service]
    PS[Payment Service]
    LS[Location Service]
    SS[AI Support Service]
    SSE[SSE Tracking Gateway]
    DB[(MongoDB Replica Set)]
    REDIS[(Redis GEO and Pub/Sub)]
    Q[BullMQ Dispatch Queue]
    W[Dispatch Worker]
    REC[Dispatch Recovery]
    AI[Gemini AI]

    C --> API
    R --> API
    D --> API
    P --> API

    API --> AUTH
    AUTH --> OS
    AUTH --> LS
    AUTH --> SS
    AUTH --> SSE
    API --> PS

    OS --> DB
    PS --> DB
    LS --> REDIS
    REC --> DB
    REC --> Q
    Q --> W
    W --> REDIS
    W --> DB
    SSE --> REDIS
    SSE --> DB
    SS --> DB
    SS --> REDIS
    SS --> AI
```

## 3. Why a Modular Monolith?

A modular monolith reduces deployment complexity while
maintaining separation between business domains.

The application contains independent controllers,
services, models, queues and workers.

The dispatch worker processes background jobs rather
than executing rider selection inside HTTP requests.

Individual components can later be extracted into
independently deployed services.

## 4. Database Design

### MongoDB

MongoDB is the durable source of truth for:

| Collection | Responsibility |
|---|---|
| Users | Identity and roles |
| Restaurants | Restaurant profile and pickup location |
| Riders | Capacity and active order counters |
| Orders | Order lifecycle and rider assignment |
| Offers | Dispatch offer lifecycle |
| PaymentEvents | Processed payment events |

### Important Indexes

Orders:

- Unique customerId and idempotencyKey combination.
- Customer and creation time.
- Restaurant and order status.
- Rider and order status.
- Status and creation time.
- Rider, payment status, status and update time.

Offers:

- Partial unique orderId index for PENDING offers.
- Unique orderId and riderId combination.
- Rider, status and expiration time.
- Status and expiration time.

PaymentEvents:

- Unique eventId.

These indexes support efficient lookups and enforce
important uniqueness constraints.

## 5. Order Idempotency

```mermaid
flowchart TD
    A[Create order request] --> B[Validate idempotency key]
    B --> C[Calculate request payload hash]
    C --> D{Existing customer and key?}
    D -->|No| E[Create order]
    D -->|Yes| F{Same request hash?}
    F -->|Yes| G[Return existing order]
    F -->|No| H[409 Conflict]
    E --> I[Unique database index]
    I --> J[Return order]
```

A unique compound index prevents concurrent requests
from creating duplicate orders.

If concurrent insertion causes a duplicate-key error,
the service reads the existing order and compares its
request hash.

The same key with a different payload returns a conflict.

## 6. Order State Machine

Valid transitions:

- PLACED to ACCEPTED or CANCELLED
- ACCEPTED to READY or CANCELLED
- READY to PICKED_UP
- PICKED_UP to DELIVERED

DELIVERED and CANCELLED are terminal states.

Role permissions and order ownership are checked
before performing status transitions.

Payment must be completed before restaurant acceptance.

## 7. Asynchronous Dispatch

```mermaid
sequenceDiagram
    participant R as Restaurant
    participant API as Order API
    participant DB as MongoDB
    participant REC as Recovery Scheduler
    participant Q as BullMQ
    participant W as Dispatch Worker
    participant G as Redis GEO
    participant D as Rider

    R->>API: Accept paid order
    API->>DB: Persist order status
    API-->>R: HTTP response
    REC->>DB: Find eligible unassigned orders
    REC->>Q: Enqueue dispatch job
    Q->>W: Process dispatch job
    W->>G: Find nearby online riders
    W->>DB: Check rider capacity
    W->>DB: Create pending offer
    D->>API: Fetch pending offers
    D->>API: Accept offer
    API->>DB: Atomic assignment transaction
    API-->>D: Assignment successful
```

### Rider Selection

1. Find riders within the configured dispatch radius.
2. Sort candidates by geographic distance.
3. Exclude offline riders.
4. Exclude unavailable riders.
5. Exclude riders at full capacity.
6. Exclude riders already offered the same order.
7. Create a pending offer for the nearest eligible rider.

The default search radius is 5 kilometres.

### Offer Expiration

Offers expire after 30 seconds.

A delayed BullMQ job changes the offer status to EXPIRED
and enqueues another dispatch attempt.

The next attempt excludes previously offered riders.

Late acceptance is rejected even if the expiration
worker has not yet updated the offer status.

## 8. Concurrency and Atomic Assignment

Offer acceptance uses a MongoDB transaction.

The transaction performs three conditional updates:

1. Change an unexpired PENDING offer to ACCEPTED.
2. Assign the rider only if the order is still unassigned
   and eligible for dispatch.
3. Increment the rider's active order count only when
   activeOrders is less than capacity.

If any operation fails, the transaction is rolled back.

This prevents partial assignment and protects against
concurrent capacity violations.

Duplicate acceptance of an already accepted offer
returns an idempotent response when appropriate.

### Why Redis Locks Are Not Required for Correctness

Redis is used for location discovery and queue processing.

The durable assignment invariants are enforced through
MongoDB conditional updates, unique indexes and
transactions.

This avoids depending on an expiring distributed lock
for assignment correctness.

### Capacity Release

Delivery and allowed cancellation transitions release
the rider's active order slot in the same transaction
as the order status update.

## 9. Rider Location Architecture

Redis stores frequently changing rider coordinates.

Data structures:

- GEO sorted set: riders:geo
- Heartbeat sorted set: riders:heartbeat

Riders send location updates approximately every 5 seconds.

The latest heartbeat determines whether a rider is online.

A rider without a heartbeat for 60 seconds is considered
offline.

GEOSEARCH finds nearby riders without scanning the
entire MongoDB rider collection.

Redis MULTI groups location and heartbeat updates.

## 10. Live Tracking

Server-Sent Events provide one-way server-to-client
streaming.

```mermaid
flowchart LR
    A[Rider Location API] --> B[Redis Pub/Sub]
    C[Order Status Update] --> B
    D[Rider Assignment] --> B
    B --> E[SSE Gateway]
    E --> F[Customer]
    G[(MongoDB)] --> E
    H[(Redis GEO)] --> E
```

The tracking gateway:

- Validates JWT and order ownership.
- Sends an initial tracking snapshot.
- Subscribes to relevant order and rider events.
- Refreshes the snapshot when events arrive.
- Uses periodic refresh as a fallback.
- Sends heartbeat comments to maintain connections.
- Releases resources when clients disconnect.
- Closes terminal order streams.

### Why SSE Instead of WebSocket?

Customers mainly receive updates rather than send
continuous messages.

SSE provides a simpler HTTP-based solution for this
one-way communication requirement.

### ETA Calculation

The system uses the Haversine formula to calculate
approximate geographic distance.

Estimated travel time assumes an average speed of
25 km/h and a road-distance multiplier of 1.3.

Before pickup, ETA includes travel to the restaurant,
travel to the customer and an approximate preparation
buffer when applicable.

After pickup, ETA uses the remaining distance to the
customer.

ETA is an estimate, not a guaranteed arrival time.

## 11. Payment Security

Payment webhooks use HMAC-SHA256 verification over
the timestamp and original raw request body.

Security checks include:

- Signature format validation.
- Constant-time signature comparison.
- Five-minute timestamp tolerance.
- Order existence validation.
- Payment amount validation.
- Duplicate event detection.

Payment event creation and order payment status updates
occur within a MongoDB transaction.

The eventId unique index prevents duplicate processing.

## 12. AI Support Architecture

```mermaid
flowchart TD
    A[Customer Question] --> B[JWT and Ownership Check]
    B --> C[Gemini AI]
    C --> D{Function Call}
    D --> E[Get Order Details]
    D --> F[Get Live Tracking]
    D --> G[Get Delay Reason]
    E --> H[Verified Tool Response]
    F --> H
    G --> H
    H --> C
    C --> I[Grounded Customer Response]
```

The AI service exposes restricted backend functions:

- get_order_details
- get_live_tracking
- get_delay_reason

Functions operate only on the authorized order.

The model cannot directly query MongoDB or select
another customer's order ID.

The system instructs Gemini to use verified data,
avoid invented ETAs and acknowledge missing information.

Tool execution rounds are limited.

AI support is rate limited to reduce abuse and cost.

Delay classification is heuristic and does not establish
a guaranteed operational cause.

## 13. Failure Handling

| Failure | Handling |
|---|---|
| Duplicate order request | Unique index and idempotent replay |
| Duplicate payment event | Unique event ID and transaction |
| Rider acceptance race | Conditional updates and transaction |
| Offer timeout | Delayed job and reassignment |
| Rider offline | Heartbeat filtering |
| Worker failure | BullMQ retry with backoff |
| Missed dispatch enqueue | Periodic recovery scan |
| Missed tracking event | Periodic snapshot refresh |
| Client disconnect | SSE cleanup |
| Gemini unavailable | Structured HTTP 503 response |

Recovery polling reduces the risk of missed dispatch
jobs but is not equivalent to a transactional outbox.

## 14. Scalability Analysis

Target workload:

- 50,000 orders per day.
- Approximately 0.58 orders per second on daily average.
- Significantly higher traffic during meal-time peaks.

For 100 riders sending a ping every 5 seconds,
the system receives approximately 20 location updates
per second.

For 10,000 riders, this becomes approximately
2,000 location updates per second.

These are workload estimates, not measured throughput.

### Scaling Strategy

- Horizontally scale stateless REST API instances.
- Run dispatch workers independently.
- Increase worker concurrency after load testing.
- Use managed MongoDB replica sets.
- Partition location and dispatch data by city or zone.
- Use shared Redis-backed rate limiting.
- Share Redis Pub/Sub subscriptions across SSE clients.
- Add load balancing and monitoring.
- Introduce transactional outbox processing.
- Implement queue backpressure and recovery pagination.

## 15. Verified Engineering Tests

Eight automated tests passed across three local runs.

Concurrency suite:
- Six tests passed in 7.301 seconds.

Offer expiry:
- One test passed in 34.145 seconds.

Live SSE tracking:
- One test passed in 2.26 seconds.

Verified scenarios include duplicate order creation,
payment replay, simultaneous offer acceptance,
capacity enforcement, late offer rejection,
automatic reassignment and live tracking.

The 200-order and 100-rider simulator is implemented.
Measured load test results are pending.

## 16. Trade-offs and Limitations

- Modular monolith simplifies development and deployment
  but provides less independent scaling than microservices.
- Recovery polling is simpler than a transactional outbox
  but adds database load and dispatch latency.
- MongoDB transactions prioritize correctness at the cost
  of additional coordination overhead.
- Geographic nearest-rider selection does not optimize
  complete delivery routes or batching.
- Previously attempted riders are permanently excluded
  for an individual order, which can prevent reassignment
  when all eligible riders have already been attempted.
- SSE subscriptions currently consume one Redis connection
  per active stream.
- ETA does not account for live traffic.
- Customer-supplied prices are unsuitable for production.
- Refund processing and payment reconciliation are not
  implemented.
- AI answers depend on external model availability and
  are not guaranteed to be free of hallucinations.
- The recovery scan has a bounded batch size.
- Production-scale throughput and high availability
  require additional benchmarking.

## 17. Future Improvements

- Route-aware order batching.
- Surge-aware rider selection.
- City-based dispatch partitioning.
- Transactional outbox.
- Trusted restaurant menu pricing.
- Production monitoring and alerting.
- Shared rate limiting.
- Improved retry and reassignment policies.
- Payment refund and reconciliation workflows.
- Traffic-aware ETA calculation.
```
