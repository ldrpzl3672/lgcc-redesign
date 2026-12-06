import { readFileSync, writeFileSync } from 'node:fs';
const path = new URL('../app.json', import.meta.url);
const app = JSON.parse(readFileSync(path,'utf8'));
const number = process.env.LGCC_IOS_BUILD_NUMBER || process.env.PROJECT_BUILD_NUMBER || app.expo.ios.buildNumber;
if (!/^[1-9][0-9]*$/.test(number)) throw new Error('The iOS build number must be a positive integer.');
app.expo.ios.buildNumber = number;
writeFileSync(path,JSON.stringify(app,null,2)+'\n');
console.log('LGCC iOS build ' + number);
