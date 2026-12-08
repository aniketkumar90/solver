export class BaseConnector {
  constructor({website,httpClient,signal}){this.website=website;this.http=httpClient;this.signal=signal;}
  async verifyConnection(){throw new Error('verifyConnection is not implemented');}
  detectTechnology(){throw new Error('detectTechnology is not implemented');}
  async getWebsiteInformation(){throw new Error('getWebsiteInformation is not implemented');}
  async discoverPages(){throw new Error('discoverPages is not implemented');}
  async getSitemap(){throw new Error('getSitemap is not implemented');}
  async getRobotsTxt(){throw new Error('getRobotsTxt is not implemented');}
  async getPageContent(){throw new Error('getPageContent is not implemented');}
  async getConnectionStatus(){throw new Error('getConnectionStatus is not implemented');}
}
