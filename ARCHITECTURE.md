# Tomato Live — Architecture and Design Decisions

**Author:** Chandra Prakash

This document explains how the backend works, why the main technologies were selected, how the system avoids race conditions, and what I would improve for a larger production deployment.

## 1. System goal

Tomato Live manages food delivery orders, assigns riders safely, streams live tracking information and answers customer questions using real data. The design target is a city handling around 50,000 orders per day. The current implementation is a modular monolith with asynchronous background processing, not a collection of independent microservices.

## 2. High-level architecture

```mermaid
flowchart TD
 C[Customer / Restaurant / Rider / Evaluator] --> API[Express REST API]
 C --> SSE[SSE tracking endpoint]
 API --> AUTH[JWT and request validation]
 AUTH --> S[Order / Payment / Rider / Support services]
 S --> DB[(MongoDB Atlas)]
 S --> R[(Redis GEO and heartbeats)]
 S --> AI[Gemini function calling]
 AI --> S
 S --> Q[BullMQ dispatch queue]
 REC[Periodic recovery] --> Q
 REC --> DB
 Q --> W[Dispatch worker]
 W --> DB
 W --> R
 W --> Q
 S --> PUB[Redis Pub/Sub]
 PUB --> SSE
 SSE --> DB
 SSE --> R
```

| Component | Responsibility |
|---|---|
| Express API | Receives requests, checks identity and validates input |
| Services | Apply business rules and coordinate storage |
| MongoDB | Durable source of truth for orders, payments, riders and offers |
| Redis | Fast location lookup, online presence and event distribution |
| BullMQ worker | Finds riders and handles expiring offers outside HTTP requests |
| Recovery service | Periodically finds eligible orders that still need dispatch |
| SSE endpoint | Sends current order and location updates to customers |
| Gemini | Produces natural-language answers from authorized server-side tools |

### Why a modular monolith?

For this assignment, a single deployable application is easier to develop, test and operate. Controllers, services, models and workers still have separate responsibilities. If traffic grows, the worker and SSE gateway can be separated without rewriting all business logic.

## 3. Data model

```mermaid
erDiagram
 USER ||--o{ ORDER : places
 USER ||--o| RESTAURANT : owns_profile
 USER ||--o| RIDER : owns_profile
 RESTAURANT ||--o{ ORDER : prepares
 RIDER o|--o{ ORDER : assigned_to
 ORDER ||--o{ OFFER : receives
 RIDER ||--o{ OFFER : receives
 ORDER ||--o{ PAYMENT_EVENT : records
```

| Collection | Important fields |
|---|---|
| users | name, email, passwordHash, role |
| restaurants | userId, name, pickup location |
| riders | userId, capacity, activeOrders, isAvailable, dispatchVersion |
| orders | customerId, restaurantId, riderId, items, total, status, paymentStatus, pickupLocation, deliveryLocation, idempotencyKey, requestHash, statusHistory |
| offers | orderId, riderId, status, distanceKm, expiresAt, acceptedAt |
| paymentevents | eventId, orderId, type, amount, payloadHash, processedAt |

MongoDB stores permanent business records. Rider location is stored in Redis because it changes frequently and needs fast geographic queries.

### Important indexes

- Unique user email prevents duplicate accounts.
- Unique customerId + idempotencyKey prevents duplicate order creation for the same customer.
- Unique payment eventId prevents duplicate processing of the same event.
- Partial unique orderId index on pending offers prevents multiple simultaneous pending offers for one order.
- Unique orderId + riderId prevents offering the same order to the same rider again.
- Rider/status, restaurant/status and order recovery indexes help common queries.
- Offer rider/status/expiry and status/expiry indexes support polling and expiry processing.

## 4. Authentication and authorization

A user logs in with an email and password. Passwords are stored as bcrypt hashes. A successful login returns a signed JWT containing the user ID and role. Middleware verifies the token and loads the user. Services then check whether that user is allowed to access or change the requested resource.

For example, a customer cannot read another customer's order, and a rider cannot update another rider's location. The evaluation actor endpoint is gated by an environment flag. Public registration creates customers, not administrators.

## 5. Order lifecycle and idempotency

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

Payment status is separate from delivery status. A restaurant cannot accept an unpaid order. The service checks the allowed transition, actor role and ownership, then uses a conditional update inside a transaction. A stale or invalid transition is rejected. Completing or cancelling an assigned order releases the rider's active capacity in the same transaction.

### What happens when a customer clicks Order twice?

The customer sends an `Idempotency-Key`. The server stores that key together with a hash of the validated request. If the same key and same request arrive again, it returns the existing order. If the key is reused for a different request, it returns a conflict. The unique MongoDB index is the final protection when multiple requests arrive at the same time.

## 6. Payment webhook

The payment provider sends a signed event. The server checks the HMAC-SHA256 signature using the raw request body and verifies that the timestamp is within five minutes. It validates the event and checks that the amount matches the order total. A MongoDB transaction records the unique event and updates payment status together.

If the provider sends the same event 20 times, only one payment record should be created. If an event ID is reused with different content, the request is rejected. The webhook is authenticated by its signature rather than a customer JWT.

## 7. Rider location and presence

Riders send latitude and longitude approximately every five seconds. The service updates two Redis structures:

| Redis structure | Purpose |
|---|---|
| `riders:geo` | Geographic coordinates for nearby-rider search |
| `riders:heartbeat` | Last location update time for each rider |

The dispatch worker uses Redis GEOSEARCH around the restaurant, with a default radius of 5 km, and sorts candidates by distance. It filters out riders whose last heartbeat is at least 60 seconds old. MongoDB is then used to check availability and capacity.

This avoids scanning every rider or writing every GPS ping to MongoDB. Redis is a fast, temporary location store; MongoDB remains authoritative for assignment.

## 8. Asynchronous dispatch

Dispatch is not performed inside the order HTTP request. A periodic recovery service identifies paid, accepted or ready orders without a rider and schedules work through BullMQ. The worker handles dispatch jobs and delayed offer-expiry jobs.

```mermaid
sequenceDiagram
 participant R as Restaurant
 participant A as API
 participant D as MongoDB
 participant Q as BullMQ
 participant W as Worker
 participant G as Redis GEO
 participant B as Rider
 R->>A: Accept paid order
 A->>D: Save ACCEPTED status
 Note over D,Q: Recovery schedules eligible orders
 Q->>W: Dispatch job
 W->>G: Find nearby online riders
 W->>D: Reserve pending offer transactionally
 W->>Q: Schedule expiry job
 B->>A: Poll pending offers
 alt Accept before expiry
 B->>A: Accept offer
 A->>D: Transaction: offer + order + rider capacity
 A-->>B: Assignment confirmed
 else No acceptance
 Q->>W: Expiry job
 W->>D: Mark offer EXPIRED
 W->>Q: Schedule next dispatch
 end
```

The worker excludes riders already offered that order, checks availability, and creates a pending offer with a default 30-second expiry. The rider discovers offers through the polling API. If no eligible rider is available, recovery can try again later. BullMQ provides background retries and delayed jobs; MongoDB checks remain necessary because jobs can be retried or processed more than once.

## 9. Concurrency and capacity — the most important part

A race condition occurs when multiple requests try to change the same data at the same time. For example, two accept requests may both see an unassigned order before either has saved its change.

### Preventing duplicate offers and overbooking

Checking only `activeOrders` is not enough. A rider with capacity 2 and zero active orders could receive many pending offers before accepting any of them.

The dispatch service uses a MongoDB transaction and updates the rider's `dispatchVersion` to create a write conflict between competing reservation transactions. It counts unexpired pending offers and checks:

```text
available capacity = capacity - activeOrders - unexpired pending offers
```

An offer is created only when available capacity is positive. The partial unique index also protects against multiple pending offers for the same order. Competing transactions are retried or rejected as appropriate.

### Accepting an offer safely

The acceptance transaction checks that the offer belongs to the rider, is pending and has not expired; that the rider is online; and that the order is paid, eligible and still unassigned. It then conditionally changes the offer to ACCEPTED, assigns the order and increments the rider's active order count only if capacity remains. If a required write fails, the transaction is rolled back.

A repeated acceptance of the same already accepted offer can return the existing successful assignment. It must not increment capacity again. A late acceptance is rejected even if the delayed expiry worker has not yet executed.

### Practical example

Rider A has capacity 1. Orders X and Y both need a rider. Only one pending offer can reserve Rider A's slot. After X is accepted, activeOrders becomes 1 and Y must wait. Once X is delivered or validly cancelled, the slot is released and Y can be offered. This behavior was verified in the production concurrency suite.

## 10. Live tracking and ETA

SSE is a long-lived HTTP response that sends updates from the server to the customer. It is simpler than WebSockets for this one-way communication requirement.

```mermaid
flowchart LR
 A[Rider location or order status change] --> B[Redis Pub/Sub]
 B --> C[SSE handler]
 D[(MongoDB order)] --> C
 E[(Redis location)] --> C
 C --> F[Customer tracking stream]
```

The handler checks order access, sends an initial snapshot, subscribes to relevant order and rider events, and periodically refreshes the snapshot as a fallback. It sends heartbeat messages to keep the stream active and cleans up on disconnect or terminal status.

ETA uses the Haversine formula for straight-line distance, a route multiplier of 1.3, and an assumed average speed of 25 km/h. Before pickup, the estimate includes the distance to the restaurant and then to the customer, plus a small preparation allowance when applicable. After pickup it uses the remaining delivery distance. If no usable rider location exists, ETA is unavailable. Delivered orders return zero remaining distance and ETA.

This is a simple estimate, not road navigation or live traffic prediction.

## 11. AI customer support

The AI endpoint accepts an order ID and a question. The backend first checks that the caller is allowed to access the order. It prepares trusted order, tracking and offer information, then exposes three tools to Gemini:

| Tool | Information returned |
|---|---|
| `get_order_details` | Current order and payment status, assignment and relevant timestamps |
| `get_live_tracking` | Rider presence/location, distance and ETA when available |
| `get_delay_reason` | Rule-based possible delay classification |

```mermaid
sequenceDiagram
 participant C as Customer
 participant S as Support service
 participant M as Gemini
 participant T as Authorized data tools
 C->>S: Where is my order?
 S->>S: Verify ownership and prepare evidence
 S->>M: Question and tool definitions
 M->>S: Request tool call
 S->>T: Execute authorized tool
 T-->>S: Verified order information
 S->>M: Tool result
 M-->>S: Grounded answer
 S-->>C: Answer, tools used and evidence
```

The model must call tools before producing an answer. Tool execution is controlled by the server, not by arbitrary model-generated database queries. The system instruction tells Gemini not to invent order status or guarantee an ETA. A bounded tool-calling loop prevents indefinite iterations.

Possible delay classifications include PAYMENT_PENDING, RESTAURANT_DELAY, RIDER_UNAVAILABLE, AWAITING_RIDER_ACCEPTANCE, OFFER_TIMEOUT, RIDER_OFFLINE, DELIVERY_DELAY, NONE and UNKNOWN. These are heuristic classifications, not proof of the actual cause. The current support endpoint has per-user rate limiting. External AI errors return a controlled HTTP 503; the latest production test passed all four scenarios after an earlier intermittent provider failure.

## 12. Reliability and failure handling

| Failure | Current handling |
|---|---|
| Repeated order request | Idempotency key, request hash and unique index |
| Duplicate payment event | Unique event ID and transaction |
| Simultaneous offer accepts | Conditional writes and transaction rollback |
| Rider stops sending location | Heartbeat filter marks rider offline |
| Rider ignores offer | Delayed expiry and next dispatch attempt |
| Dispatch job missed or interrupted | Periodic recovery of eligible orders |
| Tracking event missed | Periodic snapshot refresh |
| Customer disconnects | SSE subscription cleanup |
| Gemini unavailable | Controlled error; no invented successful response |
| Server shutdown | Stop recovery/worker, close queue and database connections |

The queue and database are separate systems. Recovery reduces the risk of missed jobs but does not provide a formal exactly-once delivery guarantee. Assignment consistency is enforced by the database.

## 13. Scaling toward 50,000 orders per day

50,000 orders per day is about 0.58 orders per second on average. Peak traffic can be much higher. Location updates may dominate the workload: 100 riders sending a ping every five seconds produce around 20 updates per second; 10,000 riders would produce around 2,000 per second.

The current design separates fast location updates from durable order writes, uses indexed geographic lookup, and moves dispatch into a queue. For a larger deployment I would separate API and worker processes, scale workers based on queue depth, use shared SSE fan-out, partition geographic workloads, add monitoring and run sustained peak-load tests. I would also add a transactional outbox and improve recovery pagination.

### Measured evidence

| Test | Result |
|---|---|
| Local integration tests | 8/8 passed |
| Production integration tests | 8/8 passed, 140.158 seconds |
| Local simulator | 200 orders assigned across 100 riders |
| Average / P95 dispatch latency | 6.83s / 8.17s |
| Local simulation duration | 15.16s |
| Duplicate assignments / capacity violations | 0 / 0 |
| Latest production AI retest | 4/4 passed |

The local simulation verifies a finite assignment workload, not sustained production throughput or 50,000 completed deliveries per day.

## 14. Trade-offs and future improvements

| Current decision | Benefit | Limitation / next improvement |
|---|---|---|
| Modular monolith | Simple deployment and debugging | Separate worker and tracking services when needed |
| MongoDB transactions | Consistent multi-document writes | Transaction contention under heavy load; measure and tune |
| Redis GEO | Fast nearby-rider search | Straight-line distance; use route and traffic data |
| Pending offer reservation | Avoids flooding rider capacity | Stale offers can temporarily reserve slots; improve cleanup |
| One offer per order/rider pair | Avoids repeatedly bothering the same rider | May strand orders; add bounded re-offer policy |
| Periodic dispatch recovery | Repairs missed scheduling | Backlog fairness and cross-system atomicity need improvement |
| SSE per client | Easy live updates | Connection overhead; shared fan-out and shutdown handling |
| Gemini function calling | Natural-language grounded support | External quota and availability; retry/circuit breaker/fallback |
| Client-supplied item prices | Simplifies evaluation | Real system needs authoritative menu prices and payment integration |
| Capacity-based multiple orders | Supports more than one active order | Does not optimize combined routes or surge scoring |

## 15. Deployment

The Express application and background worker run on Render. MongoDB Atlas stores durable data in the dedicated `tomato_live` database. Hosted Redis supports location, queue and tracking operations. Environment variables configure connections, JWT signing, evaluation access and Gemini. No real credentials belong in the repository.

The health endpoint checks MongoDB and Redis connectivity. It does not independently guarantee AI availability or future hosting uptime. Hosting plan limits, cold starts, database capacity and provider quota must be monitored during evaluation.

## 16. Summary

The main design principle is to keep MongoDB as the source of truth, Redis as the fast location and event layer, BullMQ as the background work layer, and Gemini as a controlled interface to verified information. The most important correctness rules are enforced by unique indexes, transactions and conditional writes rather than relying on request timing or the AI model.
