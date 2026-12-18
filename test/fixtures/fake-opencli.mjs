#!/usr/bin/env node
// Minimal stand-in for the real `opencli` CLI, used by the MCP integration test.
const args = process.argv.slice(2);

if (args[0] === '--version') {
  console.log('fake-opencli 0.0.0');
  process.exit(0);
}

if (args[0] === 'taobao' && args.includes('--help')) {
  console.log(
    JSON.stringify({
      site: 'taobao',
      commands: ['add-cart', 'cart', 'detail', 'reviews', 'search', 'sku', 'whoami'].map((name) => ({
        name,
      })),
    })
  );
  process.exit(0);
}

if (args[0] === 'taobao' && args[1] === 'search') {
  console.log(JSON.stringify([{ rank: 1, title: '假商品', price: '¥1.00', argv: args }]));
  process.exit(0);
}

if (args[0] === 'taobao' && args[1] === 'whoami') {
  console.log(JSON.stringify({ logged_in: true, site: 'taobao', nickname: 'tester' }));
  process.exit(0);
}

console.error(`fake-opencli: unexpected args: ${args.join(' ')}`);
process.exit(2);