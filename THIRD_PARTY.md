# Third-party software

ContextFence's own source is under the [MIT license](LICENSE). Dependencies are downloaded at build time and keep their own
licenses. The only third-party files in this repository are the Apache Maven Wrapper scripts (`backend/mvnw`, `backend/mvnw.cmd`,
Apache-2.0, headers intact) and the shadcn/ui components in `console/components/ui` (MIT, copyright shadcn, adapted).

Most dependencies use MIT, Apache-2.0, BSD or ISC. The ones with other terms:

| Component | License | How it is used |
|---|---|---|
| Logback | EPL-2.0 or LGPL-2.1 | Backend logging, unmodified |
| Jakarta Annotations | EPL-2.0 or GPL-2.0 with Classpath Exception | Backend, unmodified |
| Jakarta Activation, XML Binding | EDL-1.0 (BSD-3-Clause) | Backend, unmodified |
| libvips, through `sharp` | LGPL-3.0-or-later | Optional native library that Next.js may install, unmodified |
| caniuse-lite | CC-BY-4.0 | Browser data used by Next.js |
| certifi | MPL-2.0 | Certificate list used by the Python client |
| axe-core, lightningcss | MPL-2.0 | Development tools of the console |
| GSAP | [Standard "no charge" license](https://gsap.com/standard-license) | Animations of the web interface, unmodified. Free of charge, also commercially, but not an open-source license: it forbids use in tools that let people build animations visually in competition with Webflow |
| Schibsted Grotesk | OFL-1.1 | Font of the web interface, served by the site itself |
| Redis 7.4 | RSALv2 or SSPLv1 | Official container image, used as a cache and not redistributed. Not an open-source license; [Valkey](https://valkey.io/) is a BSD-licensed fork of an earlier Redis, not tested here |
| PostgreSQL, Jaeger | PostgreSQL License, Apache-2.0 | Official container images, not redistributed |

This project publishes source only. Anyone who distributes built container images also distributes these components and has to
meet their terms, such as including license texts. This list was compiled from package metadata on 2026-12-30, extended on 2026-12-31, and is not legal advice.
