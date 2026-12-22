# Desk hub end-to-end check (dev only)

Runs the app in headless Chrome against a local HTTPS mock of the hub API (secret path, `X-Desk-Key`, CORS for one origin, preflight, 4,000-byte cap, sessionId dedupe). All values are fake.

```
pip install playwright            # uses an installed Chrome at /usr/bin/google-chrome
cd tools/e2e
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 2 -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1"
python3 e2e.py ../.. ./out
```

`python3 swipe.py ../..` checks swipe between tabs (v2.0.1).

`python3 look.py ../..` checks both looks and Clank (v2.3.0).

Covers: one POST per burst, headers and size, payload allowlist, backup redaction, airplane mode (queue, then deliver on next launch), blank URL = zero requests, Settings save/clear, and boot with `desk.js` missing or broken.
