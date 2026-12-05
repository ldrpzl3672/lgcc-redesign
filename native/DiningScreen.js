import React,{useEffect,useRef,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,Text,View} from 'react-native';
import {randomUUID} from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import {club} from './club-api';
import {
  addPickupItem,loadMemberPickupOrders,money,orderTime,pickupMenu,pickupQuantity,pickupTotal,
  placePickupOrder,priceInCents,statusLabels
} from './pickup-data';

const green = '#19382d';
const cream = '#fffef9';

export default function DiningScreen({profile,onBack}) {
  const [view,setView] = useState('Sammy’s at the Club');
  const [catalog,setCatalog] = useState(null);
  const [category,setCategory] = useState(null);
  const [cart,setCart] = useState([]);
  const [orders,setOrders] = useState(null);
  const [expanded,setExpanded] = useState(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const [pending,setPending] = useState(null);
  const lock = useRef(false);
  const pendingKey = 'lgcc-pickup-' + profile.id;

  async function run(work) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try { await work(); }
    catch (error) { setMessage(error.message || 'Unable to complete this action.'); }
    finally {lock.current=false;setBusy(false);}
  }

  async function refreshMenu() {
    const next = await pickupMenu(club);
    setCatalog(next);
    const first = next.menu[0]?.category ?? null;
    setCategory(old=>next.menu.some(item=>item.category===old)?old:first);
    return next;
  }

  useEffect(()=>{
    run(async()=>{
      const stored = await SecureStore.getItemAsync(pendingKey);
      if (stored) setPending(JSON.parse(stored));
      await refreshMenu();
    });
  },[pendingKey]);

  function menu() {
    setView('Sammy’s at the Club');
    run(refreshMenu);
  }

  async function showOrders() {
    setView('My pickup orders');
    setOrders(await loadMemberPickupOrders(club,profile.id));
  }

  function add(item) {
    try {
      setCart(addPickupItem(cart,item));
      setMessage('');
    } catch (error) {setMessage(error.message);}
  }

  async function submit() {
    let request = pending;
    if (!request) {
      request = {
        id:randomUUID(),
        items:cart.map(({id,quantity,price_cents})=>({id,quantity,price_cents}))
      };
      await SecureStore.setItemAsync(pendingKey,JSON.stringify(request),{
        keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
      });
      setPending(request);
    }

    try { await placePickupOrder(club,request.id,request.items); }
    catch (error) {
      if (error.code === 'P0001') {
        await SecureStore.deleteItemAsync(pendingKey);
        setPending(null);
        if (/menu changed|preview menu was cleared/i.test(error.message)) {
          setCart([]);
          setView('Sammy’s at the Club');
          await refreshMenu();
        }
        throw error;
      }
      throw new Error('I couldn’t confirm the order. Retry the same order or check My orders.');
    }

    setCart([]);
    setView('My pickup orders');
    await SecureStore.deleteItemAsync(pendingKey);
    setPending(null);
    setMessage('Order placed.');
    await showOrders();
  }

  const activeItems = pending ? pending.items.map(item=>({
    ...item,name:catalog?.menu.find(candidate=>candidate.id===item.id)?.name ?? 'Menu item'
  })) : cart;
  const quantity = pickupQuantity(activeItems);
  const categories = [...new Set(catalog?.menu.map(item=>item.category) ?? [])];
  const shownMenu = catalog?.menu.filter(item=>item.category===category) ?? [];
  const dining = view==='Sammy’s at the Club';

  return <>
    <Button label={dining?'‹ Home':'‹ Dining'} onPress={dining?onBack:menu} disabled={busy} secondary />
    <Text style={styles.heading} accessibilityRole="header">{view}</Text>
    {!!message && <Text style={styles.message} accessibilityRole="alert">{message}</Text>}
    {!!pending && <Text style={styles.detail}>An order is awaiting confirmation. You can retry it without placing a second order.</Text>}
    {dining && <>
      <View style={styles.actions}>
        <Button label="My orders" onPress={()=>run(showOrders)} disabled={busy} secondary />
        {!!quantity && <Button label={pending?'Review pending order':'Review order ('+quantity+')'} disabled={busy}
          onPress={()=>{setMessage('');setView('Review pickup order');}} />}
      </View>
      <Text style={styles.detail}>{catalog ? (catalog.open?'Open for pickup':'Pickup ordering is closed.') : 'Loading menu…'}</Text>
      {!!catalog?.specials.length && <>
        <Text style={styles.subheading} accessibilityRole="header">Today’s specials</Text>
        {catalog.specials.map((special,i)=><MenuItem key={i} item={special} />)}
      </>}
      <Text style={styles.subheading} accessibilityRole="header">Menu</Text>
      {categories.length>1 && <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.categories}>
        {categories.map(name=><Button key={name} label={name||'Other'} onPress={()=>setCategory(name)}
          selected={name===category} secondary={name!==category} disabled={busy} />)}
      </ScrollView>}
      {shownMenu.map(item=><MenuItem key={item.id} item={item}
        add={catalog.open&&item.available&&priceInCents(item)!=null&&!pending?()=>add(item):null}
        quantity={cart.find(line=>line.id===item.id)?.quantity} disabled={busy} />)}
      {catalog&&!shownMenu.length && <Text style={styles.detail}>No menu items are published.</Text>}
      <Button label="Refresh menu" onPress={()=>run(refreshMenu)} disabled={busy} secondary />
    </>}
    {view==='Review pickup order' && <>
      <View style={styles.card}>
        {activeItems.map(item=><View key={item.id} style={styles.reviewRow}>
          <View style={styles.grow}>
            <Text style={styles.subheading}>{item.quantity} × {item.name}</Text>
            <Text style={styles.detail}>{money(item.price_cents*item.quantity)}</Text>
          </View>
          {!pending && <Button label="−" accessibilityLabel={'Remove one '+item.name} disabled={busy}
            onPress={()=>setCart(cart.flatMap(line=>line.id!==item.id?[line]:line.quantity>1?[{...line,quantity:line.quantity-1}]:[]))} secondary />}
        </View>)}
        <Text style={styles.subheading}>Total {money(pickupTotal(activeItems))}</Text>
        <Text style={styles.detail}>Pickup at Sammy’s · Member #{profile.memberNumber}</Text>
      </View>
      <Button label={pending?'Retry same order':'Place pickup order'}
        onPress={()=>run(submit)} disabled={busy||!quantity||(!catalog?.open&&!pending)} />
      {!!pending && <Button label="Check My orders" onPress={()=>run(showOrders)} disabled={busy} secondary />}
    </>}
    {view==='My pickup orders' && <>
      <Button label="Refresh orders" onPress={()=>run(showOrders)} disabled={busy} secondary />
      {pending && <Button label="Review pending order" onPress={()=>setView('Review pickup order')} disabled={busy} />}
      {orders && !orders.length && <Text style={styles.detail}>No pickup orders yet.</Text>}
      {orders?.map(order=><View key={order.id} style={styles.card}>
        <Pressable accessibilityRole="button" accessibilityState={{expanded:expanded===order.id}}
          onPress={()=>setExpanded(expanded===order.id?null:order.id)} style={styles.reviewRow}>
          <View style={styles.grow}>
            <Text style={styles.subheading}>{statusLabels[order.status]}</Text>
            <Text style={styles.detail}>{orderTime.format(new Date(order.created_at))} CT</Text>
          </View>
          <Text style={styles.subheading}>{money(order.total_cents)} ›</Text>
        </Pressable>
        {expanded===order.id && order.items.map(item=><Text key={item.id} style={styles.detail}>{item.quantity} × {item.name}</Text>)}
      </View>)}
    </>}
  </>;
}

function MenuItem({item,add,quantity,disabled}) {
  const cents = priceInCents(item);
  const name = item.name ?? item.title;
  return <View style={styles.card}>
    <View style={styles.reviewRow}>
      <Text style={[styles.subheading,styles.grow]}>{name}</Text>
      {cents!=null && <Text style={styles.subheading}>{money(cents)}</Text>}
    </View>
    {!!item.description && <Text style={styles.detail}>{item.description}</Text>}
    {item.available===false && <Text style={styles.detail}>Currently unavailable</Text>}
    {!!add && <Button label={quantity?'Add another · '+quantity+' in cart':'Add to order'} accessibilityLabel={'Add '+name}
      onPress={add} disabled={disabled} secondary />}
  </View>;
}

function Button({label,onPress,secondary=false,disabled=false,selected,accessibilityLabel}) {
  return <Pressable accessibilityRole="button" accessibilityState={{disabled,selected}} accessibilityLabel={accessibilityLabel}
    onPress={onPress} disabled={disabled}
    style={({pressed})=>[styles.button,secondary&&styles.secondary,(pressed||disabled)&&styles.dimmed]}>
    <Text style={[styles.label,secondary&&styles.secondaryLabel]}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  heading:{fontSize:27,fontFamily:'Georgia',fontWeight:'600',color:green},
  subheading:{fontSize:16,fontWeight:'700',color:green},
  detail:{fontSize:14,lineHeight:19,color:'#536258'},
  message:{fontSize:14,color:'#72551e'},
  card:{padding:12,gap:6,borderWidth:1,borderColor:'#dddcd0',backgroundColor:cream,borderRadius:12},
  categories:{gap:7},
  actions:{flexDirection:'row',flexWrap:'wrap',gap:8},
  reviewRow:{minHeight:44,flexDirection:'row',alignItems:'center',gap:8},
  grow:{flex:1,flexShrink:1},
  button:{minHeight:44,minWidth:44,paddingHorizontal:12,paddingVertical:8,justifyContent:'center',backgroundColor:green,borderRadius:9},
  secondary:{backgroundColor:cream,borderWidth:1,borderColor:'#c4d0c7'},
  label:{color:'#fffaf0',fontSize:14,fontWeight:'650',textAlign:'center'},
  secondaryLabel:{color:green},dimmed:{opacity:.55}
});
