import { SolverConnectorAdapter } from './solver-connector-adapter.js';
import { CustomRestAdapter } from './custom-rest-adapter.js';
import { CustomGraphQLAdapter } from './custom-graphql-adapter.js';
import { WordPressAdapter } from './wordpress-adapter.js';
import { ShopifyAdapter } from './shopify-adapter.js';
import { WixAdapter } from './wix-adapter.js';
import { WebflowAdapter } from './webflow-adapter.js';

export class ProviderRegistry {
  constructor(adapters = []) {
    this.adapters = new Map();
    for (const adapter of adapters) {
      this.register(adapter);
    }
  }

  register(adapter) {
    this.adapters.set(adapter.provider, adapter);
    return this;
  }

  get(provider) {
    return this.adapters.get(provider) || null;
  }

  listProviders() {
    return [...this.adapters.values()].map(adapter => ({
      provider: adapter.provider,
      adapterVersion: adapter.adapterVersion,
      capabilities: adapter.describeCapabilities()
    }));
  }
}

export function createDefaultProviderRegistry() {
  return new ProviderRegistry([
    new SolverConnectorAdapter(),
    new CustomRestAdapter(),
    new CustomGraphQLAdapter(),
    new WordPressAdapter(),
    new ShopifyAdapter(),
    new WixAdapter(),
    new WebflowAdapter()
  ]);
}
