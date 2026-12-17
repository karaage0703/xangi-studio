[日本語](README.md) | English

# xangi-studio

A [xangi](https://github.com/karaage0703/xangi) extension for reviewing PRs and documents and editing drafts.

<p>
  <img src="docs/images/xangi-studio-cover.png" width="640" alt="xangi-studio cover with a document icon, a manuscript diff, and a sticky note">
</p>

## Key features

- Import GitHub PRs, repositories, and documents
- Read diffs, AI reviews, and software overviews
- Edit and save drafts, and preview HTML
- Request work from xangi with your artifacts

## Quickstart

Requires Node.js 22.12 or later, xangi, and an authenticated GitHub CLI.

```bash
npm ci
npm run build
gh auth status
xangi extension link ./xangi-extension.json
xangi extension start xangi-studio
xangi extension doctor xangi-studio
```

After registration, open xangi-studio in the xangi Web UI.

## Documentation

- [Usage](docs/en/usage.md) — Setup and operation
- [Design](docs/en/design.md) — Architecture and data management

## Development

See the [testing guide](docs/en/testing.md) for development and validation details.

```bash
npm run format:check
npm run build
npm test
```

## License

[MIT](LICENSE)
