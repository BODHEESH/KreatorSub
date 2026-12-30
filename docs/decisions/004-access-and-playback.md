# 004: Access and playback

- Starting a checkout grants nothing. Only a provider event with a valid signature over the exact bytes does.
- Events are stored before they are applied, are unique by provider event id, and are retried by us if applying fails.
- One function, `isEntitled`, decides access. The feed, playback, likes and comments all use it.
- Playback returns cookies for one version of one video for 10 minutes. A person who loses access keeps at most that.
- Locked reels show a separately stored, blurred poster. The clear poster address is never sent to them.
- This stops sharing links. It does not stop screen recording. DRM is a paid, later decision.
