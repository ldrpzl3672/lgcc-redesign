import React from 'react';
import {Pressable,StyleSheet,Text,View} from 'react-native';

export const memberStyles = StyleSheet.create({
  title:{fontSize:27,fontFamily:'Georgia',fontWeight:'600',color:'#19382d'},
  heading:{fontSize:16,fontWeight:'700',color:'#19382d'},
  detail:{fontSize:14,lineHeight:19,color:'#536258'},
  message:{fontSize:14,lineHeight:19,color:'#72551e'},
  card:{padding:12,gap:7,borderWidth:1,borderColor:'#dddcd0',backgroundColor:'#fffef9',borderRadius:12},
  row:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:7},
  input:{minHeight:44,borderWidth:1,borderColor:'#c4d0c7',borderRadius:9,padding:9,color:'#19382d',backgroundColor:'#fffef9',fontSize:16},
  button:{minHeight:44,minWidth:44,paddingHorizontal:10,paddingVertical:7,justifyContent:'center',backgroundColor:'#19382d',borderRadius:9},
  outline:{backgroundColor:'#fffef9',borderWidth:1,borderColor:'#c4d0c7'},
  buttonLabel:{fontSize:14,fontWeight:'650',color:'#fffaf0',textAlign:'center'},
  outlineLabel:{color:'#19382d'},
  dim:{opacity:.55}
});

export function MemberButton({label,onPress,outline=false,disabled=false,selected,accessibilityLabel}) {
  const s=memberStyles;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{disabled,selected}}
    onPress={onPress} disabled={disabled}
    style={({pressed})=>[s.button,outline&&s.outline,(pressed||disabled)&&s.dim]}>
    <Text style={[s.buttonLabel,outline&&s.outlineLabel]}>{label}</Text>
  </Pressable>;
}

export function MemberHeader({title,back='‹ Home',onBack,disabled=false,message}) {
  const s=memberStyles;
  return <>
    <MemberButton label={back} onPress={onBack} outline disabled={disabled} />
    <Text style={s.title} accessibilityRole="header">{title}</Text>
    {!!message && <Text style={s.message} accessibilityRole="alert">{message}</Text>}
  </>;
}

export function MemberCard({title,children}) {
  const s=memberStyles;
  return <View style={s.card}>
    {!!title && <Text style={s.heading} accessibilityRole="header">{title}</Text>}
    {children}
  </View>;
}
