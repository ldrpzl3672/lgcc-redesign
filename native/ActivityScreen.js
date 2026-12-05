import React,{useEffect,useState} from 'react';
import {Pressable,Text} from 'react-native';
import {club} from './club-api';
import {MemberButton,MemberCard,MemberHeader,memberStyles as s} from './MemberControls';
import {loadMemberPickupOrders,money,orderTime,statusLabels} from './pickup-data';
import {useMemberTask} from './useMemberTask';

export default function ActivityScreen({profile,onBack}) {
  const [orders,setOrders]=useState(null);
  const [expanded,setExpanded]=useState(null);
  const {busy,message,run}=useMemberTask();
  async function load() {setOrders(await loadMemberPickupOrders(club,profile.id));}
  useEffect(()=>{run(load);},[profile.id]);
  return <>
    <MemberHeader title="Member Activity" back="‹ My account" onBack={onBack} disabled={busy} message={message} />
    <MemberCard title="Pickup orders">
      <MemberButton label="Refresh orders" onPress={()=>run(load)} disabled={busy} outline />
      {orders?.length===0&&<Text style={s.detail}>No pickup orders yet.</Text>}
      {orders?.map(order=><MemberCard key={order.id}>
        <Pressable onPress={()=>setExpanded(expanded===order.id?null:order.id)} accessibilityRole="button"
          accessibilityState={{expanded:expanded===order.id}} style={{minHeight:44,justifyContent:'center'}}>
          <Text style={s.heading}>{statusLabels[order.status]} · {money(order.total_cents)} ›</Text>
          <Text style={s.detail}>{orderTime.format(new Date(order.created_at))} CT</Text>
        </Pressable>
        {expanded===order.id&&order.items.map(item=><Text style={s.detail} key={item.id}>{item.quantity} × {item.name}</Text>)}
      </MemberCard>)}
    </MemberCard>
    <MemberCard title="Restaurant purchases">
      <Text style={s.detail}>Posted restaurant purchases will appear here after restaurant records are connected.</Text>
    </MemberCard>
    <MemberCard title="Membership dues">
      <Text style={s.detail}>Dues and payment history will appear here after club office records are connected.</Text>
    </MemberCard>
  </>;
}
