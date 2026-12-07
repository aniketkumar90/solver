import {GenericConnector} from '../generic/generic-connector.js';
export class ConnectorManager{constructor({httpClient}={}){this.httpClient=httpClient;}forWebsite(website){return new GenericConnector({website,httpClient:this.httpClient});}}
