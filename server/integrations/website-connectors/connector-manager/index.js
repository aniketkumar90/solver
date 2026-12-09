import { GenericConnector } from '../generic/generic-connector.js';
import { createDefaultProviderRegistry } from '../adapters/registry.js';

export class ConnectorManager {
  constructor({ httpClient, apiHttpClient, signal, registry = createDefaultProviderRegistry() } = {}) {
    this.httpClient = httpClient;
    this.apiHttpClient = apiHttpClient;
    this.signal = signal;
    this.registry = registry;
  }

  forWebsite(website) {
    return new GenericConnector({ website, httpClient: this.httpClient, signal: this.signal });
  }

  forIntegration(provider) {
    return this.registry.get(provider);
  }

  listProviders() {
    return this.registry.listProviders();
  }
}
