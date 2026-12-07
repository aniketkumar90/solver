export function websiteAccessFilter(user,websiteId){const filter={websiteId};if(user.role!=='super_admin')filter.owner=user._id;return filter;}
export function canWriteConnector(user){return user.role==='super_admin'||user.role==='website_manager';}
