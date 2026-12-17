# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| CORS Host Spoofing | `src/middleware/security.ts` | 68 | CORS origin allowlist previously evaluated `X-Forwarded-Host` and arbitrary `Host` headers, allowing attackers to reflect untrusted origins. | High | Fixed | Removed `X-Forwarded-Host` handling and restricted dynamic host matching to `localhost`, `127.0.0.1`, or the configured `APP_URL` hostname. |
| IPv4-Mapped IPv6 & DNS Rebinding SSRF | `src/middleware/security.ts` | 168, 263 | External URL validation checked string hostnames synchronously without resolving DNS records or decoding hex/dotted `::ffff:` IPv4-mapped IPv6 addresses. | High | Fixed | Added `extractMappedIpv4FromIpv6` (`::ffff:127.0.0.1`, `::ffff:7f00:1`), rejected URLs with embedded credentials, and added `validateExternalHttpUrlAsync` with bounded `dns.lookup` verification. |
| Outbound Redirect SSRF | `src/lib/web-search.ts`, `src/lib/ml-adapters.ts` | 210, 128 | Webpage extraction and ML adapter fetches followed HTTP redirects automatically without re-validating redirect destinations. | High | Fixed | Switched webpage fetching to `redirect: 'manual'` with per-hop `validateExternalHttpUrlAsync` checks and bounded streaming reads; set `redirect: 'error'` on ML endpoints. |
| Unverified Email Admin Provisioning | `src/db/queries.ts`, `server.ts` | 47, 244 | Initial admin role assignment compared email strings without checking Firebase `email_verified` status. | High | Fixed | Passed `Boolean(req.user!.email_verified)` across authenticated routes and required `emailVerified === true` before assigning the admin role. |
| Revoked Session Token Acceptance | `src/middleware/auth.ts` | 27 | Firebase ID token verification did not enforce token revocation checks. | Medium | Fixed | Enabled `adminAuth.verifyIdToken(token, true)` and added explicit `401` handling for `auth/id-token-revoked`. |
| Missing CSP & API Cache Controls | `src/middleware/security.ts` | 14 | Responses lacked `Content-Security-Policy`, cross-domain policy headers, and `Cache-Control: no-store` on `/api/*`. | Medium | Fixed | Added a strict CSP compatible with embedded preview frames and Firebase/Turnstile scripts, plus `no-store` caching headers for API routes. |
| Decompression Bombs & Dangerous Extensions | `src/middleware/security.ts`, `server.ts` | 314, 333, 1159 | Uploaded files were checked by MIME and magic bytes, without blocking dangerous extensions or inspecting image header dimensions prior to processing. | Medium | Fixed | Added `validateUploadExtension` (blocking `.html`, `.svg`, `.js`, `.php`, `.exe`, `.sh`) and `checkImageDimensions` (rejecting >45M pixels or >16384px sides). |
| Corrupted Audio Accepted as Valid | `server.ts`, `src/lib/video-processor.ts` | 614, 102 | Audio uploads passed magic-byte inspection without stream probing, allowing truncated/corrupted containers into downstream analysis. | Medium | Fixed | Added async `probeAudioMetadata` verification with `ffprobe` and returned HTTP `400` on invalid or unplayable audio containers. |
| Error Status & Detail Leakage | `server.ts` | 1367 | `POST /api/demo/media/:modality` previously coerced explicit `400` validation errors into `500` and surfaced raw `error.message` strings on internal failures. | Medium | Fixed | Preserved `400`/`503` client/capacity statuses and replaced raw internal `500` error text with safe generic messages and structured server logs. |
| Blocking Event-Loop Media Subprocesses | `src/lib/video-processor.ts`, `src/lib/concurrency.ts` | 43, 22 | `execSync` blocked the single Node.js event loop during FFmpeg/FFprobe calls without global worker concurrency limits. | High | Fixed | Replaced `execSync` with async `spawn(..., { shell: false })` timeouts (`SIGTERM`/`SIGKILL`), strict stream caps, and bounded `AsyncSemaphore` (`maxConcurrent=4`). |
| Unbounded ML Decoding & Unsafe Pickle Loading | `ml_service/app/main.py`, `ml_service/app/detectors/*` | 30, 12 | Base64 payloads had no upper size guard, OpenCV capture loops were unbounded without guaranteed release, and model loading lacked path containment. | Medium | Fixed | Added `42MB` base64 / `30MB` binary limits, optional fail-closed `ML_REQUIRE_TOKEN`, PIL `MAX_IMAGE_PIXELS=45_000_000`, `os.path.realpath` containment, and bounded OpenCV/FFmpeg durations. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server.ts`, `src/lib/logger.ts` | Gemini, search, and ML secrets stay server-side in `process.env`; structured logs redact tokens, headers, API key prefixes, and binary payloads. |
| Database Queries | `src/db/queries.ts`, `src/db/index.ts` | Parameterized Drizzle ORM queries with bounded pool timeouts (`statement_timeout: 15_000`) and transient connection retries. |
| Access Control & Jobs | `src/middleware/auth.ts`, `src/lib/concurrency.ts`, `server.ts` | Protected investigation and `/api/jobs/*` endpoints require verified tokens and enforce owner-scoped queries (`user.id` / `ownerId`). |
| Media Temp Cleanup | `src/lib/video-processor.ts` | Ephemeral temporary working directories are always deleted in `finally` blocks after FFmpeg inspection completes. |

---

## PoC Verification

### CORS Spoofing via `X-Forwarded-Host`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Origin Resource Sharing Misconfiguration |
| Impact | High |
| Affected File | `src/middleware/security.ts:68` |
| Test Scenario | `GET /api/health` with `Origin: https://evil.example` and `X-Forwarded-Host: evil.example` |

#### How It Was Fixed
Removed all trust in `X-Forwarded-Host` inside `restrictedCors` and allowed dynamic host matching only for `localhost`, `127.0.0.1`, or the hostname parsed from `process.env.APP_URL`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request with `Origin: https://evil.example` arrives at `restrictedCors` | Enters origin check |
| 2 | `src/middleware/security.ts:68` inspects `req.headers.host` instead of `X-Forwarded-Host` | `evil.example` is not trusted |
| 3 | `allowedSet.has('https://evil.example')` evaluates to `false` on `/api/*` | **Rejected with HTTP 403** |

#### Conclusion
**Fix Verified** - Untrusted origins cannot gain CORS access by spoofing `X-Forwarded-Host` or `Host` headers.

---

### IPv4-Mapped IPv6 & DNS-Rebinding SSRF
#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery |
| Impact | High |
| Affected File | `src/middleware/security.ts:168` |
| Test Scenario | Submitting `http://[::ffff:7f00:1]/secret` or `https://user:pass@example.com` as `sourceUrl` to `/api/demo/verify` |

#### How It Was Fixed
`extractMappedIpv4FromIpv6` decodes both dotted and hex `::ffff:` IPv6 addresses into IPv4 octets checked against private/loopback/CGNAT ranges, while `validateExternalHttpUrlAsync` resolves DNS records (`all: true`) and rejects any private target before fetching or following manual redirects.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `sourceUrl` enters `/api/demo/verify` (`server.ts:361`) or `extractWebpageContent` (`src/lib/web-search.ts:210`) | Calls `validateExternalHttpUrlAsync` |
| 2 | `extractMappedIpv4FromIpv6` (`src/middleware/security.ts:168`) decodes `7f00:1` to `[127, 0, 0, 1]` | Matched by `isPrivateIpv4Octets` (`127.0.0.0/8`) |
| 3 | Validation returns `{ valid: false }` prior to any outbound `fetch` | **Blocked with HTTP 400** |

#### Conclusion
**Fix Verified** - Embedded credentials, IPv4-mapped IPv6 addresses, internal DNS resolutions, and unsafe redirects are blocked before network connections open.

---

### Image Decompression Bomb & Executable Upload Filtering
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unrestricted File Upload / Resource Exhaustion |
| Impact | Medium |
| Affected File | `src/middleware/security.ts:314`, `src/middleware/security.ts:333` |
| Test Scenario | Uploading a crafted PNG with `IHDR` dimensions `20000x20000` or an `.svg` / `.html` filename to `/api/demo/media/image` |

#### How It Was Fixed
Added `validateUploadExtension` to block script/executable extensions and enforce per-modality extension allowlists, plus `checkImageDimensions` to inspect PNG/JPEG/WebP header dimensions prior to resizing or ML inference.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Upload arrives at `validateMediaUploadPayload` (`server.ts:1159`) | Runs extension check first |
| 2 | Valid extensions pass to `detectFileSignature` and `checkImageDimensions` (`server.ts:1190`) | Reads `20000x20000` from PNG `IHDR` |
| 3 | Exceeds `maxSide` (16384) and `maxPixels` (45M) | **Rejected with HTTP 400 before decoding** |

#### Conclusion
**Fix Verified** - Oversized image headers and dangerous file extensions are rejected at the upload boundary without allocating pixel buffers.

---

### Unverified Email Admin Escalation & Job IDOR Protection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Broken Access Control |
| Impact | High |
| Affected File | `src/db/queries.ts:47`, `src/lib/concurrency.ts:213`, `server.ts:1658` |
| Test Scenario | Account provisioning with `emailVerified = false`, or polling `/api/jobs/:jobId` for another user's job ID |

#### How It Was Fixed
Admin role initialization now requires `Boolean(req.user!.email_verified)` alongside email matching, Firebase verification enforces revocation checking (`verifyIdToken(token, true)`), and `AsyncJobManager.getForOwner(jobId, req.user!.uid)` strictly scopes job retrieval to the creating user.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Authenticated request arrives at `requireAuth` (`src/middleware/auth.ts:27`) | Revoked tokens rejected with HTTP 401 |
| 2 | `getOrCreateUser` (`src/db/queries.ts:47`) checks `emailVerified` | Unverified emails receive `'analyst'` role only |
| 3 | `GET /api/jobs/:jobId` (`server.ts:1658`) invokes `asyncJobManager.getForOwner(jobId, req.user!.uid)` | Cross-owner access returns `null` -> **HTTP 404** |

#### Conclusion
**Fix Verified** - Unverified identities cannot claim elevated roles, revoked sessions are denied, and async verification jobs are isolated per owner.
