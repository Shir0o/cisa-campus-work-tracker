# Changelog

## [1.22.1](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.22.0...v1.22.1) (2027-01-01)


### Bug Fixes

* **privacy:** scrub Sentry exception, extra, context, and URL PII ([#2355](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2355)) ([8d2b115](https://github.com/Shir0o/cisa-campus-work-tracker/commit/8d2b11588a90f2d27c7bdabdf33ff30e0da8a392))
* **ui:** align signup inputs, chips, and age gate with Ink tokens ([#2356](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2356)) ([a545e50](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a545e5082d7af7a9629bd86588807a23c71043a5))

## [1.22.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.21.0...v1.22.0) (2026-12-31)


### Features

* **security:** isolate reviewer accounts to qa-db and log access ([#2344](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2344)) ([b9ed36d](https://github.com/Shir0o/cisa-campus-work-tracker/commit/b9ed36d8f106f8a003f8ced945329871ba2e231a))

## [1.21.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.8...v1.21.0) (2026-12-31)


### Features

* **accounts:** silence test accounts and clear what they leave nightly ([#2340](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2340)) ([e5a5c13](https://github.com/Shir0o/cisa-campus-work-tracker/commit/e5a5c137be9e9a63ff0fbc2368d92ee8524ded91))

## [1.20.8](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.7...v1.20.8) (2026-12-31)


### Bug Fixes

* **deps:** pin ws and glob overrides to patched versions (closes [#2339](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2339)) ([#2341](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2341)) ([f7ad018](https://github.com/Shir0o/cisa-campus-work-tracker/commit/f7ad0186e543c05de15fb7a18520510cdc5340aa))

## [1.20.7](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.6...v1.20.7) (2026-12-31)


### Bug Fixes

* **privacy:** scrub Sentry/email logs, drop Gemini roster, block backups ([#2337](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2337)) ([00c2742](https://github.com/Shir0o/cisa-campus-work-tracker/commit/00c2742c6e285ea74bef81854de43e9c960536d5))

## [1.20.6](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.5...v1.20.6) (2026-12-31)


### Bug Fixes

* **mobile:** update minimatch override to &gt;=11.0.25 (alert [#303](https://github.com/Shir0o/cisa-campus-work-tracker/issues/303)) ([#2331](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2331)) ([f51384b](https://github.com/Shir0o/cisa-campus-work-tracker/commit/f51384bedfa9895db3c8b5664509faca70b4109c))

## [1.20.5](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.4...v1.20.5) (2026-12-28)


### Bug Fixes

* **compliance:** age gate, sign-up copy, task/notification rules, CSP, vault disclosure ([#2322](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2322)) ([897aa95](https://github.com/Shir0o/cisa-campus-work-tracker/commit/897aa955b910ff372908e407144f811cdf4b67be))

## [1.20.4](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.3...v1.20.4) (2026-12-25)


### Bug Fixes

* **deps:** upgrade domutils to &gt;=4.1.0 via css-select override (alerts [#286](https://github.com/Shir0o/cisa-campus-work-tracker/issues/286)-296) ([#2312](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2312)) ([7e0a2e5](https://github.com/Shir0o/cisa-campus-work-tracker/commit/7e0a2e5ab25850d681524ed07655df5721f06153))

## [1.20.3](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.2...v1.20.3) (2026-12-23)


### Bug Fixes

* **ios:** declare todo and prayerHidden on WidgetSnapshot.Labels ([#2308](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2308)) ([09b6943](https://github.com/Shir0o/cisa-campus-work-tracker/commit/09b69431fe50dda8b7ad3e5248b301b13ef1cc8d))

## [1.20.2](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.1...v1.20.2) (2026-12-22)


### Bug Fixes

* **privacy:** minimize mobile widget snapshot text and exclude backups (closes [#2303](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2303)) ([#2304](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2304)) ([af99f6b](https://github.com/Shir0o/cisa-campus-work-tracker/commit/af99f6bd8f3d9ebe080166df4a91e83654438275))

## [1.20.1](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.20.0...v1.20.1) (2026-12-20)


### Bug Fixes

* **ios:** stop the launch crash App Review hit on 1.18.5 and gate releases on a launch check ([#2301](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2301)) ([4cce986](https://github.com/Shir0o/cisa-campus-work-tracker/commit/4cce986179deabaf3ae5a7eb578d9430b61ad1a2))

## [1.20.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.19.0...v1.20.0) (2026-12-16)


### Features

* **mobile:** tighten widget follow-ups from [#2254](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2254) review ([#2266](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2266)) ([#2268](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2268)) ([2234f67](https://github.com/Shir0o/cisa-campus-work-tracker/commit/2234f67fff41efff4047f004d8fe517ffc791f29))

## [1.19.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.18.5...v1.19.0) (2026-12-16)


### Features

* **mobile:** home and lock screen widgets + What's new sheet ([#2254](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2254)) ([6284858](https://github.com/Shir0o/cisa-campus-work-tracker/commit/6284858adede89d93a86467003e6c6f22050ed67))

## [1.18.5](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.18.4...v1.18.5) (2026-12-16)


### Bug Fixes

* **deps:** patch semver ReDoS in functions and mobile (alerts [#276](https://github.com/Shir0o/cisa-campus-work-tracker/issues/276), [#277](https://github.com/Shir0o/cisa-campus-work-tracker/issues/277), [#278](https://github.com/Shir0o/cisa-campus-work-tracker/issues/278)) ([#2260](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2260)) ([97ed5c7](https://github.com/Shir0o/cisa-campus-work-tracker/commit/97ed5c73629a53a1396c5028faf62b36963dadc4))

## [1.18.4](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.18.3...v1.18.4) (2026-12-16)


### Bug Fixes

* **privacy:** harden pushToken rule, scrub error logs, and self-host fonts ([#2249](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2249)) ([96affa8](https://github.com/Shir0o/cisa-campus-work-tracker/commit/96affa86dcc6dd53b709aad20b898e18e901bf01))

## [1.18.3](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.18.2...v1.18.3) (2026-12-15)


### Bug Fixes

* **deps:** override css-what to &gt;=8.1.0 (alerts 268-270, 273) ([#2233](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2233)) ([2aa8d1d](https://github.com/Shir0o/cisa-campus-work-tracker/commit/2aa8d1d3a8da33443227a54368d12995f082e737))

## [1.18.2](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.18.1...v1.18.2) (2026-12-09)


### Bug Fixes

* **announcements:** count every recipient, read past the newest 50, purge test posts ([#2199](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2199)) ([c8c482b](https://github.com/Shir0o/cisa-campus-work-tracker/commit/c8c482b1df8c50d9a0367f610b5c5d3f971ee786))

## [1.18.1](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.18.0...v1.18.1) (2026-12-09)


### Bug Fixes

* **mobile:** stop re-showing the splash on every auth emission ([#2197](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2197)) ([6eb72a7](https://github.com/Shir0o/cisa-campus-work-tracker/commit/6eb72a72c2276cf84feca7de53dc50044d411339)), closes [#2057](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2057)

## [1.18.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.17.3...v1.18.0) (2026-12-07)


### Features

* remove Google Sheet attendance reading from the app ([#2110](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2110)) ([0804bb6](https://github.com/Shir0o/cisa-campus-work-tracker/commit/0804bb6e9f4b4d66e1469d69ea4d9bbc67c65310))

## [1.17.3](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.17.2...v1.17.3) (2026-12-03)


### Bug Fixes

* **deps:** bump websocket-driver and node-forge overrides ([#2093](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2093)) ([34082b0](https://github.com/Shir0o/cisa-campus-work-tracker/commit/34082b087c0537f13f4f038b19cb5b56a0e95d0d))

## [1.17.2](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.17.1...v1.17.2) (2026-12-02)


### Bug Fixes

* **deps:** bump minimatch and tar overrides ([#2079](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2079)) ([484a0a0](https://github.com/Shir0o/cisa-campus-work-tracker/commit/484a0a085003ca74ef1787d873b15c4bc6ad9a20))

## [1.17.1](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.17.0...v1.17.1) (2026-11-27)


### Bug Fixes

* **sentry:** report only from production builds ([#2069](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2069)) ([1c73b02](https://github.com/Shir0o/cisa-campus-work-tracker/commit/1c73b026bf3e82db8a4f4a4ee53831ab064d50cd))

## [1.17.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.16.0...v1.17.0) (2026-11-19)


### Features

* **announcements:** cut chats; announcements as a card with Got it ([#2032](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2032)) ([a67bd8e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a67bd8e1915eb8c14d95f28d366ffd26962fff5b))
* **contact:** lean the contact page, My Day, prayer cards and search ([#2042](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2042)) ([2f23e6f](https://github.com/Shir0o/cisa-campus-work-tracker/commit/2f23e6fe2ede55457dd97839373cf0875e77807a))
* **directory:** cut the Journey board; steps move to Settings ([#2035](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2035)) ([67e186b](https://github.com/Shir0o/cisa-campus-work-tracker/commit/67e186b1d0fed240e194a01a04091195c9b59264))
* **goal:** the day's goal shows until a chosen date ([#2040](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2040)) ([f34d0ce](https://github.com/Shir0o/cisa-campus-work-tracker/commit/f34d0ce3448e81732ca0eab53679291998284bb9))
* **i18n:** remove Spanish ([#2027](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2027)) ([4fc8fb7](https://github.com/Shir0o/cisa-campus-work-tracker/commit/4fc8fb73a66ca8ed1552cae86990ae245610bb21))
* **lean:** Combine, Bible study, Coordination and Vault ([#2043](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2043)) ([735f77d](https://github.com/Shir0o/cisa-campus-work-tracker/commit/735f77d646b056c1afa03276b4d1086c70cf0247))
* **notifications:** notify only what is addressed to you ([#2046](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2046)) ([dfe44a1](https://github.com/Shir0o/cisa-campus-work-tracker/commit/dfe44a176ce704162c4b9ba8bbaba1e7513fb115))
* **outreach:** remove the monthly park outing log ([#2029](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2029)) ([6f36053](https://github.com/Shir0o/cisa-campus-work-tracker/commit/6f360539cea2c80c125104506506dbaa9ba93bb1))
* **pages:** lean Looking back, Gatherings, Around and To ask ([#2038](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2038)) ([309cdb1](https://github.com/Shir0o/cisa-campus-work-tracker/commit/309cdb128afd69fc81f9a5960826459de6216881))
* **prayer:** team prayer is per person ([#2047](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2047)) ([470f037](https://github.com/Shir0o/cisa-campus-work-tracker/commit/470f037318cd7891dd922a112b3f8e0178c88322))
* **questions:** remove Questions for the team ([#2031](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2031)) ([6c36b9b](https://github.com/Shir0o/cisa-campus-work-tracker/commit/6c36b9b7825f2884a42336885f161abf32d1245a))
* **quick-add:** parse a note into a person and their next step ([#2044](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2044)) ([de920ec](https://github.com/Shir0o/cisa-campus-work-tracker/commit/de920ec18c05788f4b769a68dbfdccf9742d8ed5))
* **roles:** remove the Student and Community roles ([#2033](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2033)) ([9fe3d3e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9fe3d3ec3805973c381f3cd2b81b506a10b5206f))
* **settings:** lean Settings, Help, Reports and Smart Import ([#2036](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2036)) ([3d35da4](https://github.com/Shir0o/cisa-campus-work-tracker/commit/3d35da4fe110e65555ba315ea2c0dc5d254ec91f))
* **translate:** remove the reading-translation stack ([#2028](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2028)) ([5b7792d](https://github.com/Shir0o/cisa-campus-work-tracker/commit/5b7792d3c9484a6206e24f5a848c78e4abe2926d))
* **visits:** a Visit is an interaction type, for several people at once ([#2034](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2034)) ([9fbd9a3](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9fbd9a3beb2e1730700a94750e0d4fe5b499c396))
* **widgets:** a Quick add widget on the Android home screen ([#2048](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2048)) ([af22415](https://github.com/Shir0o/cisa-campus-work-tracker/commit/af22415d6f2267197b604a1ddde1663f6b8212fd))
* **widgets:** the Quick add widget on iPhone ([#2051](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2051)) ([74a7941](https://github.com/Shir0o/cisa-campus-work-tracker/commit/74a794160e4a5a5df5936801aa4db719336bf408))


### Bug Fixes

* **audit:** close the final cut-or-keep review gaps ([#2049](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2049)) ([f187b97](https://github.com/Shir0o/cisa-campus-work-tracker/commit/f187b97848016cd910de5e266dd49ff619f64b6b))
* **mobile:** polish To ask empty state, submit button, and switch toggle ([#2022](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2022)) ([76825c0](https://github.com/Shir0o/cisa-campus-work-tracker/commit/76825c0800c8e135edf40856f990e30dc6228a0f))
* **mobile:** prevent V2Seg text overflow and V2Input keyboard drop ([#2024](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2024)) ([a18a916](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a18a91635b09ec1067b861334c7c74b0efba5e80))


### Refactoring

* **prayer:** drop the transitional team prayer fallback ([#2052](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2052)) ([5c93c6f](https://github.com/Shir0o/cisa-campus-work-tracker/commit/5c93c6f9ae2fe917f5c8e243f51bd5a9b5e928ec))

## [1.16.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.15.1...v1.16.0) (2026-11-13)


### Features

* plain messages with [@mentions](https://github.com/mentions); bring to team prayer ([#2003](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2003)) ([9478ce1](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9478ce15fdcc296d5132e15c707d3087deb7a683))

## [1.15.1](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.15.0...v1.15.1) (2026-11-11)


### Bug Fixes

* **deps:** override deepmerge to 4.1.2 (alert [#170](https://github.com/Shir0o/cisa-campus-work-tracker/issues/170)) ([#1999](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1999)) ([d09a60b](https://github.com/Shir0o/cisa-campus-work-tracker/commit/d09a60b696efcf7ea2d10310c4086ed3e7c7118c))

## [1.15.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.14.0...v1.15.0) (2026-11-06)


### Features

* **to-ask:** dismiss and post an update on each line, plus a native To ask screen ([#1986](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1986)) ([0dbee18](https://github.com/Shir0o/cisa-campus-work-tracker/commit/0dbee18849798fb3bd3e05b70427f9b38c4faf02))


### Bug Fixes

* **deps:** bump glob to resolve post-timeout traversal (alert [#185](https://github.com/Shir0o/cisa-campus-work-tracker/issues/185)) ([#1988](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1988)) ([a85dcfc](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a85dcfc538b6b5a0f4894c64486970dd303473f5))
* **mobile:** override minimatch to &gt;=11.0.1 (alert [#192](https://github.com/Shir0o/cisa-campus-work-tracker/issues/192)) ([#1989](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1989)) ([fdaba31](https://github.com/Shir0o/cisa-campus-work-tracker/commit/fdaba31e0be8638bc6b2285bdda18bb957b57fc4))

## [1.14.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.13.1...v1.14.0) (2026-11-01)


### Features

* **settings:** let a Trainee open their own preferences ([#1819](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1819)) ([#1927](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1927)) ([ed4d595](https://github.com/Shir0o/cisa-campus-work-tracker/commit/ed4d5955bcc34bd7d022a2b163b93b6451b1f88c))


### Bug Fixes

* **ci:** unblock the mobile build and settle the popup focus race ([#1942](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1942)) ([8963e0b](https://github.com/Shir0o/cisa-campus-work-tracker/commit/8963e0be1700374c29f2299ebd7b16c8129a2301)), closes [#1929](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1929) [#1924](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1924)
* **copy:** claim a question was asked of you only if you care ([#1711](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1711)) ([#1925](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1925)) ([050ef90](https://github.com/Shir0o/cisa-campus-work-tracker/commit/050ef9034500977553caf3c1d3676a5b441c41c6))
* **deps:** bump minimatch in mobile via override (alert [#5](https://github.com/Shir0o/cisa-campus-work-tracker/issues/5)) ([#1949](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1949)) ([9635217](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9635217e58282f278273e851f5d310b7942f7d7c))
* **deps:** bump minimatch, glob, node-forge (alerts [#184](https://github.com/Shir0o/cisa-campus-work-tracker/issues/184)-[#191](https://github.com/Shir0o/cisa-campus-work-tracker/issues/191)) ([#1955](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1955)) ([ae2fef0](https://github.com/Shir0o/cisa-campus-work-tracker/commit/ae2fef06c78a098bf8187ee9ecc868642c2d15ec))
* **deps:** bump tar in mobile via override (alert [#15](https://github.com/Shir0o/cisa-campus-work-tracker/issues/15)) ([#1944](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1944)) ([a9b37c9](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a9b37c954288a5982bc127e3e5683e6354bcc46d))
* **deps:** make the mobile lockfile installable on npm 11 ([#1951](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1951)) ([63df9f7](https://github.com/Shir0o/cisa-campus-work-tracker/commit/63df9f786aef7315ffd469a4d03efe0862ca73bb)), closes [#1950](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1950)
* **deps:** remediate security vulnerabilities across packages ([#171](https://github.com/Shir0o/cisa-campus-work-tracker/issues/171)) ([#1930](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1930)) ([deded26](https://github.com/Shir0o/cisa-campus-work-tracker/commit/deded269929204a2ea621fe332524562b91afaf9))
* **mobile:** give the People search a clear button ([#1707](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1707)) ([#1956](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1956)) ([5c97297](https://github.com/Shir0o/cisa-campus-work-tracker/commit/5c972975255241cb2bff238eda29c4cca93ef3a6))
* **mobile:** keep every field above the keyboard with one rule ([#1943](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1943)) ([#1960](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1960)) ([987b1cc](https://github.com/Shir0o/cisa-campus-work-tracker/commit/987b1cc1c748592739e279341a39d16d4a6846e3))

## [1.13.1](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.13.0...v1.13.1) (2026-10-28)


### Bug Fixes

* **copy:** give each messaging word one meaning ([#1918](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1918)) ([58d114e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/58d114ee11caa14f5e34e935ab18938637f9cae3))
* **my-notes:** say an unlinked note's replies stay in-app ([#1855](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1855)) ([#1895](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1895)) ([d265a4e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/d265a4ebc43843384c679f7721b7c4a44f791a46))

## [1.13.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.12.0...v1.13.0) (2026-10-25)


### Features

* **feedback:** record the mobile screen and flag captured screenshots in issues ([#1750](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1750)) ([ac4308f](https://github.com/Shir0o/cisa-campus-work-tracker/commit/ac4308f47f983e911226204b26866e8de754ddaa))
* **mobile:** choose when a logged conversation happened ([#1798](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1798)) ([4394d25](https://github.com/Shir0o/cisa-campus-work-tracker/commit/4394d25d2933aceabd9f73da8af959c436fb2448))
* **mobile:** one Today card per stream, Seen it for plain texts ([#1793](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1793)) ([#1797](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1797)) ([3c00477](https://github.com/Shir0o/cisa-campus-work-tracker/commit/3c00477b0c4168ff5bd6d7bb9c2ee4156baab117))
* **mobile:** pick a date for the log sheet's follow-up ([#1709](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1709)) ([#1748](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1748)) ([4f55b81](https://github.com/Shir0o/cisa-campus-work-tracker/commit/4f55b81e79703cfafa4c7d1c6204f07b7d077669))
* **mobile:** step pills on People replace The Journey screen ([#1800](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1800)) ([#1799](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1799)) ([52d18f0](https://github.com/Shir0o/cisa-campus-work-tracker/commit/52d18f073868af3477851aaea994f86fbb8932cb))


### Bug Fixes

* **mobile:** holding a conversation row opens its action sheet ([#1706](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1706)) ([#1778](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1778)) ([b6e0c21](https://github.com/Shir0o/cisa-campus-work-tracker/commit/b6e0c21aef81e6f671a9dc1bda9afca0eab9e9e6))
* **mobile:** re-anchor the Maestro rows after The Journey left ([#1864](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1864)) ([#1873](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1873)) ([47ee279](https://github.com/Shir0o/cisa-campus-work-tracker/commit/47ee2798a1b314800428a87dac2859012666fcf3))
* **mobile:** right-align the feedback sheet's sent buttons ([#1705](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1705)) ([#1753](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1753)) ([299437f](https://github.com/Shir0o/cisa-campus-work-tracker/commit/299437ff5bb8aeb751119d02840049c860d3acf2))
* **mobile:** stop a conversation flashing as it opens ([#1710](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1710)) ([#1747](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1747)) ([7c3fe73](https://github.com/Shir0o/cisa-campus-work-tracker/commit/7c3fe7388839a1648d6afea76162e88f7a291564))

## [1.12.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.11.0...v1.12.0) (2026-10-22)


### Features

* **metrics:** cross-platform daily performance & quality tracking pipeline (closes [#1677](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1677)) ([#1686](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1686)) ([c719a27](https://github.com/Shir0o/cisa-campus-work-tracker/commit/c719a27dd49cfda119d979b5c4689a05ac1e83d5))
* **mobile:** add CampusModeScreen for the on-campus home (D5, raised) ([#1717](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1717)) ([c94a806](https://github.com/Shir0o/cisa-campus-work-tracker/commit/c94a806deb524a18ff1453fd28efd77e6eeb1a56))
* **mobile:** off-campus Today with a clear footer, tap-to-read and Undo ([#1719](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1719)) ([fae78e2](https://github.com/Shir0o/cisa-campus-work-tracker/commit/fae78e27f18c562440696cd8c67ce23177df4682))
* **mobile:** switch the trainee home to campus mode on campus ([#1724](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1724)) ([9f0e06a](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9f0e06a14fc10f9cd5b64afe68550ab737877b7f))
* **mobile:** synthetic bundle metrics & export performance tracking in daily pipeline (closes [#1687](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1687)) ([#1688](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1688)) ([baff7e4](https://github.com/Shir0o/cisa-campus-work-tracker/commit/baff7e4a117fda94a5eb9d1e7cf69d3a7f3326f5))


### Bug Fixes

* **mobile-e2e:** fix curl flag from -FsSL to -fsSL for Maestro installation ([#1632](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1632)) ([#1642](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1642)) ([a67f7c5](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a67f7c5d0a570fcb7874bf93ec4ac7149628720f))
* **mobile:** keep name-bearing prayer buttons on one line ([#1703](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1703)) ([#1734](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1734)) ([d9bc9c8](https://github.com/Shir0o/cisa-campus-work-tracker/commit/d9bc9c86c295a8fb0b8f875ed15b714afd82bc78))
* **mobile:** mark raised theme hex tokens for the colour guard ([#1715](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1715)) ([#1722](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1722)) ([124c3d3](https://github.com/Shir0o/cisa-campus-work-tracker/commit/124c3d31d1777a18acde69efef54de06d3ba12e5))
* **mobile:** pin the clock in the off-campus Today tests ([#1728](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1728)) ([a2032b2](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a2032b2cb5980ed93c725bfa67f20b1f163a53fe)), closes [#1726](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1726)
* **mobile:** push content and inputs above soft keyboard in shared shells (closes [#1704](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1704)) ([#1718](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1718)) ([81f1470](https://github.com/Shir0o/cisa-campus-work-tracker/commit/81f1470499e8d30329370cee6ce8a329d13a9da7))
* **mobile:** say so when a Today card's body is cut off ([#1715](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1715)) ([#1725](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1725)) ([19484e8](https://github.com/Shir0o/cisa-campus-work-tracker/commit/19484e8ee551ca23f95c8249b2a70ddddf4db50f))

## [1.11.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.10.0...v1.11.0) (2026-10-14)


### Features

* **mobile:** enable native autocorrect and spellcheck in feedback note (closes [#1413](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1413)) ([#1616](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1616)) ([ff77ae2](https://github.com/Shir0o/cisa-campus-work-tracker/commit/ff77ae233bf5adbfa4114c479f46e578a03965ee))


### Bug Fixes

* **mobile:** clarify tab titles, strict ink inversion, and touch targets ([#1584](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1584)) ([15ec158](https://github.com/Shir0o/cisa-campus-work-tracker/commit/15ec1588df19b450d658e5a47efa442a3cf1d99a))
* **mobile:** keep the caret in place when typing mid-text in sheet fields ([#1619](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1619)) ([6f6f214](https://github.com/Shir0o/cisa-campus-work-tracker/commit/6f6f214991b59227df14b94a68f08e1f63f2deed))

## [1.10.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.9.0...v1.10.0) (2026-10-12)


### Features

* **contacts:** warn when adding a person who may already exist ([#1510](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1510)) ([#1545](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1545)) ([69a251c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/69a251c82a3f6966e4dd3b9bfc3535d52e521127))
* **i18n:** two-way English &lt;-&gt; Spanish reading translation ([#1407](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1407)) ([#1538](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1538)) ([f9554fb](https://github.com/Shir0o/cisa-campus-work-tracker/commit/f9554fb745cb93e62c6a345ce561af1c8bbecea8))


### Bug Fixes

* **contacts:** combine/undo review fixes for Combine contacts and Combine tags ([#1569](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1569)) ([e966a49](https://github.com/Shir0o/cisa-campus-work-tracker/commit/e966a49ad9fad55767074307892130c65d81fc44))
* **mobile:** add missing i18n keys so contact and settings labels render ([#1537](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1537)) ([643af67](https://github.com/Shir0o/cisa-campus-work-tracker/commit/643af67dfbdc0855f65825578d5f22c18187a2bc)), closes [#1415](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1415)
* **mobile:** disable Android IME autocorrect on multiline inputs ([#1514](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1514)) ([#1541](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1541)) ([05ed25e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/05ed25ead100a17dd442f21515463ed440f6822e))
* **mobile:** keep bottom-pinned inputs above the Android keyboard ([#1414](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1414)) ([#1542](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1542)) ([3011c57](https://github.com/Shir0o/cisa-campus-work-tracker/commit/3011c57162c7a593ac7bac1c9cb2ba929ccde73c))
* **mobile:** scope the People touches feed to the reader ([#1411](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1411)) ([#1535](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1535)) ([1ecbf09](https://github.com/Shir0o/cisa-campus-work-tracker/commit/1ecbf09b887a4548996f6a4e7e56735ac38e0a18))
* **prayers:** keep off-page prayers off "On our hearts" ([#1406](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1406)) ([#1527](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1527)) ([9eefbde](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9eefbde136b04f3b35fcab66ae9f96e68ac6463f))


### Refactoring

* **prayers:** make every prayer write choose its team flag ([#1556](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1556)) ([9bb1b9c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9bb1b9cccd2839b5edf7d244a67d68f8eb0d8942))

## [1.9.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.8.4...v1.9.0) (2026-10-08)


### Features

* **contacts:** edit year and major; year tags move into year ([#1348](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1348)) ([#1354](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1354)) ([a259476](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a2594767aa9c8ecaebd8dddb789230d9da805a88))
* **contacts:** show combined-from banner on the kept contact ([#1434](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1434)) ([#1506](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1506)) ([ae97bee](https://github.com/Shir0o/cisa-campus-work-tracker/commit/ae97beeef64f6d3d328bdeb5162ed702e13964f6))
* **contacts:** store and edit standard tags ([#1437](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1437)) ([#1508](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1508)) ([969e16c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/969e16c52fe11ca1e662e25a181884a4023aa48b))
* **streams:** edit your own Conversation message, web and phone ([#1280](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1280)) ([#1307](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1307)) ([f8740a1](https://github.com/Shir0o/cisa-campus-work-tracker/commit/f8740a1eb1c2e06aff21167a8a2390be3b1849c6))
* **streams:** phone announcements read on view, with the poster's receipts ([#1277](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1277)) ([#1283](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1283)) ([557538e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/557538e151ea0f9212dfd491869d84dec2d5f6d6))
* **streams:** phone chat and announcements ([#1262](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1262)) ([#1276](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1276)) ([a50a9da](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a50a9da624fa917fa50006223c3e4f2ddf34b835))
* **streams:** phone chat audience headers, hidden-message decision, left-aligned skeleton ([#1279](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1279)) ([#1294](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1294)) ([d88332a](https://github.com/Shir0o/cisa-campus-work-tracker/commit/d88332a326cbba0d1226ffc6fa284e23311848d5))
* **streams:** phone composer — [@mention](https://github.com/mention) picker and chat attachments ([#1278](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1278)) ([#1285](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1285)) ([e13b910](https://github.com/Shir0o/cisa-campus-work-tracker/commit/e13b9106d0d3e13e275669c84c3a039a6fe1736e))
* **streams:** phone person screen — Conversation, Full-timers switch, Story Threads ([#1261](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1261)) ([#1273](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1273)) ([4057fcb](https://github.com/Shir0o/cisa-campus-work-tracker/commit/4057fcb7133ff76b20cd2d7de95416cc95c3ae8c))
* **streams:** tick checklist, drop dead CSS and keys, parity, Make a to-do ([#1327](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1327)) ([42c03c9](https://github.com/Shir0o/cisa-campus-work-tracker/commit/42c03c96dace467adc8548a9744bb7dea58f5ab9)), closes [#1304](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1304)


### Bug Fixes

* **announcements:** ship the behaviour the rework promised ([#1243](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1243)) ([#1267](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1267)) ([db0077e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/db0077e5ee22fd42e425cd3aa27b9acccdb56523))
* **contacts:** retire the contact Group (role) field ([#1345](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1345)) ([#1352](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1352)) ([713c715](https://github.com/Shir0o/cisa-campus-work-tracker/commit/713c715d6091feed87c9fdac065710acf46252c3))
* **gatherings:** keep only roster members under We missed ([#1394](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1394)) ([bc7e4e2](https://github.com/Shir0o/cisa-campus-work-tracker/commit/bc7e4e28eb1c6cacb43d8ee675aa1d22d79857bd)), closes [#1383](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1383)
* **mobile:** save how-we-met and location edits ([#1355](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1355)) ([a071839](https://github.com/Shir0o/cisa-campus-work-tracker/commit/a071839b7b8ee815bef52aea9fb57665229d8ff7))
* **notifications:** open a message's Thread from its notification ([#1303](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1303)) ([#1333](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1333)) ([31b962c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/31b962c7ae5566cc187f8b27e933971799b20177))

## [1.8.4](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.8.3...v1.8.4) (2026-09-29)


### Bug Fixes

* **rules:** scope interactions and comments reads to the contact's visibility ([#1219](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1219)) ([48c2b5e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/48c2b5e637293eb2f79176c4b613af14f45d6ef8))
* **rules:** scope threads reads to the contact's visibility ([#1223](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1223)) ([9de6d4e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9de6d4edcf531c5cec662869bc58be4bea0744d0))

## [1.8.3](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.8.2...v1.8.3) (2026-09-23)


### Bug Fixes

* **mobile:** disable Sentry auto upload during release builds when Sentry project is unconfigured ([#1201](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1201)) ([fca6e8a](https://github.com/Shir0o/cisa-campus-work-tracker/commit/fca6e8af68b38bf8b71c89464124e90c355a99e2))

## [1.8.2](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.8.1...v1.8.2) (2026-09-23)


### Bug Fixes

* **mobile:** resolve image-size metro bundling and xmldom plist parsing in release builds ([#1198](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1198)) ([09f112c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/09f112c1edda5002b6a5e13d257143bc6d236cf7))

## [1.8.1](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.8.0...v1.8.1) (2026-09-23)


### Bug Fixes

* **mobile:** resolve project fingerprint and xml parsing failures in release build ([#1195](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1195)) ([111489d](https://github.com/Shir0o/cisa-campus-work-tracker/commit/111489dfa4654eb0ce502e719feb1145a3c327bd))

## [1.8.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.7.0...v1.8.0) (2026-09-23)


### Features

* **whats-new:** setup release video hosting and manual capture workflow ([#1151](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1151)) ([#1160](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1160)) ([17b228e](https://github.com/Shir0o/cisa-campus-work-tracker/commit/17b228ea047ac7bc545712a6c166b29d3aff933d))


### Bug Fixes

* **mobile:** add BFA toggle to sign-up form, remove from settings ([#1174](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1174)) ([6c25d5c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/6c25d5cfa15808f94d3663d68eb7f777608d4070))
* **mobile:** end the eternal loading skeleton on read errors and add Sentry monitoring ([#1173](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1173)) ([ed61062](https://github.com/Shir0o/cisa-campus-work-tracker/commit/ed61062f9db18d1122e198b44f4670f1d44b251d))
* **mobile:** keep bottom safe-area edge on Screen for Android edge-to-edge ([#1175](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1175)) ([b085100](https://github.com/Shir0o/cisa-campus-work-tracker/commit/b085100a598c6eb18f0d0a09cbc5a5b817fc34b3))
* **mobile:** override @xmldom/xmldom to 0.9.x and bump joi to clear dependabot alerts ([#1158](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1158)) ([e7b0a4a](https://github.com/Shir0o/cisa-campus-work-tracker/commit/e7b0a4ad8d170429c2e558be3451bd3cde270d56))
* **notifications:** propagate team actions to trainees and ensure Android delivery ([#1166](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1166)) ([#1170](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1170)) ([da7d5f7](https://github.com/Shir0o/cisa-campus-work-tracker/commit/da7d5f741070950e8ee127362f95c6626da1c5b3))
* **notifications:** push every bell entry to web, PWA and native devices ([#1177](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1177)) ([4539c66](https://github.com/Shir0o/cisa-campus-work-tracker/commit/4539c662618e12e8df80f39bd5d18aa52ed314c1))
* **security:** resolve Dependabot vulnerabilities and CodeQL code scanning alerts ([#1165](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1165)) ([b2672cc](https://github.com/Shir0o/cisa-campus-work-tracker/commit/b2672cc32cf5b463f169da92fae74f12fd5c5309))

## [1.7.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.6.0...v1.7.0) (2026-09-20)


### Features

* **auth:** add TOTP multi-factor authentication across web and mobile ([#1146](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1146)) ([#1146](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1146)) ([ee4054c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/ee4054c547cd342d76753c1dfc8b9d4944f821e1))
* **board:** add QR code for coordination doc guest links on web and mobile ([#1149](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1149)) ([897e15f](https://github.com/Shir0o/cisa-campus-work-tracker/commit/897e15f1db8bd2a067ade9ba146fcc9d49c9cd01))
* delete a single conversation thread message (author or admin) ([#1126](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1126)) ([#1138](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1138)) ([320ac0a](https://github.com/Shir0o/cisa-campus-work-tracker/commit/320ac0a9b51f512b23bd8b27c45afddbd4d1688f))
* **mobile:** add Your notes read-back view ([#1137](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1137)) ([688d381](https://github.com/Shir0o/cisa-campus-work-tracker/commit/688d38154ca668e577ee92cae48068d6ff374565))
* **mobile:** bring the BFA intake tag to mobile, mirroring web ([#1117](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1117)) ([#1148](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1148)) ([2f36b75](https://github.com/Shir0o/cisa-campus-work-tracker/commit/2f36b751809fbd5c43bdedfc338cb3c70a0344a5))
* remove emoji reactions everywhere, keep heart-only encourage ([#1107](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1107)) ([#1141](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1141)) ([d023efc](https://github.com/Shir0o/cisa-campus-work-tracker/commit/d023efc5942065da88aa9efe14ab14799de11259))
* **security:** configure Firebase App Check for web with monitoring-first rollout ([#1145](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1145)) ([832434c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/832434c1f71bf14581041845a1203339e943f949))
* **translator:** show already-Spanish content as-is, en→es only ([#1043](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1043)) ([#1111](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1111)) ([60a3972](https://github.com/Shir0o/cisa-campus-work-tracker/commit/60a3972304186b5bfe697fcd6f47acf7a1d39869))
* **whats-new:** add What's New Video release companion ([#1151](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1151)) ([#1153](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1153)) ([3de5eee](https://github.com/Shir0o/cisa-campus-work-tracker/commit/3de5eee850132ff36921f23a184489ac00c9aef9))
* **whats-new:** auto-draft release notes on each release tag ([#1147](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1147)) ([c6a7bfa](https://github.com/Shir0o/cisa-campus-work-tracker/commit/c6a7bfad774557ec0f41a3ae4114cc865fa5075b))

## [1.6.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.5.0...v1.6.0) (2026-09-17)


### Features

* **attendance:** move attendance onto the Gathering ([#958](https://github.com/Shir0o/cisa-campus-work-tracker/issues/958)) ([#1027](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1027)) ([f97da39](https://github.com/Shir0o/cisa-campus-work-tracker/commit/f97da3987f8ab5dcbb08169964f808d6a577d13b))
* **bible-study:** copy a permanent per-week link, not just the latest ([#1098](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1098)) ([cd590f2](https://github.com/Shir0o/cisa-campus-work-tracker/commit/cd590f2e653f467c131adc7d9c498def2e7a6538))
* **contact:** denormalise contact ties into visibleTo, and backfill ([#1024](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1024) phase 4, part 1/2) ([#1035](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1035)) ([5cbea6c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/5cbea6c9d70206d287cbae5b2803008cc5a6c404))
* **contacts:** founders are co-equal and the current-term widening retires ([#1054](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1054)) ([#1084](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1084)) ([e1f9647](https://github.com/Shir0o/cisa-campus-work-tracker/commit/e1f96471f877dbbc0aa805f5f32339487f6ae832))
* **contacts:** remove the contact caregiver field and care transfer ([#1053](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1053)) ([#1083](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1083)) ([21133ef](https://github.com/Shir0o/cisa-campus-work-tracker/commit/21133ef511cc93bf7b8de104bb7b11f827bbb783))
* **partners:** dated pairing model — types + interval logic ([#1048](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1048)) ([#1078](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1078)) ([b924e3c](https://github.com/Shir0o/cisa-campus-work-tracker/commit/b924e3cbdefd49aa13819c1bf37e9f7b04c541ac))
* **release:** one authored record rendered as announcement + nudge ([#1021](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1021)) ([#1046](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1046)) ([0df0207](https://github.com/Shir0o/cisa-campus-work-tracker/commit/0df0207832f27ab7de827729950e41a64780a69e))
* **sheep:** cared for by reads who has taken a person on — your sheep becomes a contact tie ([#1051](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1051)) ([#1081](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1081)) ([cd37271](https://github.com/Shir0o/cisa-campus-work-tracker/commit/cd37271abf21b99739f85f02170c805a07ec9238))


### Bug Fixes

* **contact:** enforce contact visibility on mobile, and cut team scope by effective role ([#1024](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1024)) ([#1031](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1031)) ([5049c98](https://github.com/Shir0o/cisa-campus-work-tracker/commit/5049c987ec30f12abe749dcb9cd44d3dbcfe000f))
* **mobile:** derive the app version from the release tag, never commit it ([#1040](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1040)) ([#1057](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1057)) ([88232f6](https://github.com/Shir0o/cisa-campus-work-tracker/commit/88232f634f38530907b5ae2069dd1415443e7306))
* **mobile:** don't re-dismiss a self-dismissed bottom sheet ([#1066](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1066)) ([4372612](https://github.com/Shir0o/cisa-campus-work-tracker/commit/4372612c98f8cb46bbee121a35472110b5a15ab1))

## [1.5.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.4.2...v1.5.0) (2026-09-14)


### Features

* **contacts:** allow co-owners to manage collaborators and fix impersonation bypass ([#1013](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1013)) ([#1017](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1017)) ([8b20de3](https://github.com/Shir0o/cisa-campus-work-tracker/commit/8b20de342293de7bf88d7316e221c96bc77f34f7))

## [1.4.2](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.4.1...v1.4.2) (2026-09-14)


### Bug Fixes

* **mobile,core:** fix trainee impersonation crash and scope queue messages ([#1006](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1006)) ([9553efe](https://github.com/Shir0o/cisa-campus-work-tracker/commit/9553efecddbfbc5735458b3b73a02c6097ee53bf))
* **mobile:** anchor the fastlane lane's paths to the project root ([#1008](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1008)) ([f45fcc1](https://github.com/Shir0o/cisa-campus-work-tracker/commit/f45fcc179a4fc43452e1ee6160263aa2d18e3518))

## [1.4.1](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.4.0...v1.4.1) (2026-09-14)


### Bug Fixes

* **mobile:** actually raise Gradle JVM memory, and bound the build ([#1001](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1001)) ([6336115](https://github.com/Shir0o/cisa-campus-work-tracker/commit/63361159a839027296cdfd01288258a4f0dacf87))
* **mobile:** give Gradle metaspace 2 GiB, not 1 ([#1003](https://github.com/Shir0o/cisa-campus-work-tracker/issues/1003)) ([edb6cfb](https://github.com/Shir0o/cisa-campus-work-tracker/commit/edb6cfbb73e33e86a71fa4fa96b27defd2af1664))

## [1.4.0](https://github.com/Shir0o/cisa-campus-work-tracker/compare/v1.3.8...v1.4.0) (2026-09-14)


### Features

* **feedback:** capture screenshots in-app, show them to admins, never sync to GitHub ([#984](https://github.com/Shir0o/cisa-campus-work-tracker/issues/984)) ([e9c20a2](https://github.com/Shir0o/cisa-campus-work-tracker/commit/e9c20a251c5cb677cef1ce07cf6728c4de8fc81c))
* **mobile:** attach Play release notes after eas submit ([#994](https://github.com/Shir0o/cisa-campus-work-tracker/issues/994)) ([4c40576](https://github.com/Shir0o/cisa-campus-work-tracker/commit/4c40576ca47552f6a092824dacbc9b0079e481ca))
* **mobile:** automate the mobile release to Play internal and TestFlight ([#991](https://github.com/Shir0o/cisa-campus-work-tracker/issues/991)) ([b9e70ce](https://github.com/Shir0o/cisa-campus-work-tracker/commit/b9e70ce94253dda51c263caa924eddf8ae2028bb))
* **mobile:** mobile pass follow-ups for touch targets, action ordering, loading fallback, and off-palette pages ([#761](https://github.com/Shir0o/cisa-campus-work-tracker/issues/761)) ([#807](https://github.com/Shir0o/cisa-campus-work-tracker/issues/807)) ([d79ac42](https://github.com/Shir0o/cisa-campus-work-tracker/commit/d79ac4219ecc8495dcd3ca3813f6e33612962d2e))
* tailor-made What's New popups with release note compilation and git commit fallback ([#812](https://github.com/Shir0o/cisa-campus-work-tracker/issues/812)) ([#816](https://github.com/Shir0o/cisa-campus-work-tracker/issues/816)) ([1f189d3](https://github.com/Shir0o/cisa-campus-work-tracker/commit/1f189d334cb356a1f3dddfc1a336fc8e08abdc00))
* **threads:** let a Full-timer ask a Trainee about a contact, and make it land ([#813](https://github.com/Shir0o/cisa-campus-work-tracker/issues/813)) ([#844](https://github.com/Shir0o/cisa-campus-work-tracker/issues/844)) ([5afb132](https://github.com/Shir0o/cisa-campus-work-tracker/commit/5afb132ea84907d93fbc65485350c07290810b27))
* **whats-new:** categorize release notes with color badges and tighten layout ([#821](https://github.com/Shir0o/cisa-campus-work-tracker/issues/821)) ([#824](https://github.com/Shir0o/cisa-campus-work-tracker/issues/824)) ([145876a](https://github.com/Shir0o/cisa-campus-work-tracker/commit/145876a74d756e3e06d037226d2e4948fc266679))


### Bug Fixes

* **inbox:** scope trainee waiting items to contacts in care ([#795](https://github.com/Shir0o/cisa-campus-work-tracker/issues/795)) ([5eb0eba](https://github.com/Shir0o/cisa-campus-work-tracker/commit/5eb0eba9aa8b7a752a2073869e3fea70bbc8dbd9))
* **mobile:** register the push token the moment permission is granted ([#977](https://github.com/Shir0o/cisa-campus-work-tracker/issues/977)) ([#981](https://github.com/Shir0o/cisa-campus-work-tracker/issues/981)) ([b84f3e9](https://github.com/Shir0o/cisa-campus-work-tracker/commit/b84f3e90b9c7b0892d3f37ba5848f18a82c34f8b))
* **mobile:** restore purple background for android adaptive icon ([#843](https://github.com/Shir0o/cisa-campus-work-tracker/issues/843)) ([9887763](https://github.com/Shir0o/cisa-campus-work-tracker/commit/98877633a1e0d305812613255bc7efe651925972))
* **mobile:** use brand purple background for splash screen ([#847](https://github.com/Shir0o/cisa-campus-work-tracker/issues/847)) ([54e9000](https://github.com/Shir0o/cisa-campus-work-tracker/commit/54e9000417ba49352233301ee2fb1d39974ab389))
