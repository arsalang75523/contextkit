# Homepage guide chat

Each client IP receives five answers in a 24-hour window. The site reserves a slot before inference and releases it if inference fails. The separate short-window abuse limits still apply.

The Docker Compose app binds port 3000 to loopback. Keep it inaccessible directly from the public internet. In the existing Nginx location that proxies to the app, overwrite the header with the verified visitor address:

```nginx
proxy_set_header X-Real-IP $remote_addr;
```

If a CDN is in front of Nginx, configure Nginx to resolve the real address only from that CDN's trusted proxy ranges; otherwise its edge addresses will be counted as visitors. Do not copy visitor-supplied forwarding headers into `X-Real-IP`. If the trusted header is absent or invalid, the chat returns `guide_chat_ip_unavailable` instead of putting everyone in one bucket.

After deploy, verify that the first browser has zero remaining after its fifth answer and another network still has five. Browsers on the same public IP, including users behind the same NAT, share an allowance.
