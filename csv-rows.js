export function parseCsvRows(source) {
  const text = source.replace(/^\uFEFF/,'');
  const rows=[];
  let row=[];
  let field='';
  let quoted=false;
  let closedQuote=false;
  function finishField(){
    row.push(field.trim());
    field='';
    closedQuote=false;
  }
  function finishRow(){
    finishField();
    rows.push(row);
    row=[];
  }
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quoted){
      if(ch==='"'){
        if(text[i+1]==='"'){field+='"';i++;}
        else{quoted=false;closedQuote=true;}
      }else field+=ch;
    }else if(ch===',')finishField();
    else if(ch==='\n'||ch==='\r'){
      if(ch==='\r'&&text[i+1]==='\n')i++;
      finishRow();
    }else if(closedQuote){
      if(ch!==' '&&ch!=='\t')throw new Error('Check the text after a closing quote.');
    }else if(ch==='"'){
      if(field.trim())throw new Error('A quoted cell must start with a quote.');
      field='';
      quoted=true;
    }else field+=ch;
  }
  if(quoted)throw new Error('The CSV contains an unclosed quote.');
  if(row.length||field||closedQuote)finishRow();
  return rows;
}
