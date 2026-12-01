Bounce page for card links (`https://open.slub.cc/t/<env>/<thread>`, `/new?card=<gid>`): hands off to `slubcode://`.

Deploy: `bunx wrangler@4.20.0 deploy` from this folder. It is a Worker with static assets on the shared Slub Cloudflare account, with the custom domain open.slub.cc; every path serves `index.html`.
