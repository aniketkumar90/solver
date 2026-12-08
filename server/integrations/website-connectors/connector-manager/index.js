import {GenericConnector} from '../generic/generic-connector.js';
export class ConnectorManager{constructor({httpClient,signal}={}){this.httpClient=httpClient;this.signal=signal;}forWebsite(website){return new GenericConnector({website,httpClient:this.httpClient,signal:this.signal});}}
