export const names={product:'QA produkt',meal:'QA posiłek',item:'QA pozycja',recipe:'QA receptura',drink:'QA woda'};
export const clock='2026-03-26T11:00:00Z';
export function warsaw(instant){
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw',dateStyle:'short'}).format(new Date(instant));
  const date=new Date(day+'T00:00:00Z');
  const index=(date.getUTCDay()+6)%7;
  date.setUTCDate(date.getUTCDate()-index);
  return {day,week:date.toISOString().slice(0,10),index};
}
export function seed(sqlite,owner,instant){
  const {day,week,index}=warsaw(instant);
  const registry={
    products:[{id:'qa-product',name:names.product,aliases:[],unit:'g',kind:'durable',addedAlcohol:false}],
    stocks:[{id:'qa-stock',productId:'qa-product',location:'pantry',quantity:250,availableOn:day}],
    recipes:[{id:'qa-recipe',name:names.recipe,servings:1,minutes:5,ingredients:[{name:names.product,quantity:50,unit:'g'}],steps:['QA krok']}]
  };
  sqlite.prepare('INSERT INTO nutrichef_registry VALUES(?,?,?)').run(owner,1,JSON.stringify(registry));
  sqlite.prepare('INSERT INTO nutrichef_weeks VALUES(?,?,?,?)').run(owner,week,1,JSON.stringify({
    days:{[index]:{0:{name:names.meal,recipe:'',ingredients:[[names.product,50,'g']]}}},
    items:[{name:names.item,amount:'50 g',bought:false,price:null}],budget:400
  }));
}
