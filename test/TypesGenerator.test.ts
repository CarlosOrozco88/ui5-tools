import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import ts from 'typescript';
import { diffModels, generateTypes, parseMetadata, toIdentifier } from '../src/OData/TypesGenerator';

const V2 = `<?xml version="1.0"?>
<edmx:Edmx Version="1.0" xmlns:edmx="http://schemas.microsoft.com/ado/2007/06/edmx" xmlns:sap="http://www.sap.com/Protocols/SAPData">
 <edmx:DataServices m:DataServiceVersion="2.0" xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">
  <Schema Namespace="ZORDER_SRV">
   <EntityType Name="Order" sap:label="Sales order">
    <Key><PropertyRef Name="Id"/></Key>
    <Property Name="Id" Type="Edm.String" Nullable="false"/>
    <Property Name="Created" Type="Edm.DateTime" sap:label="Created */ on"/>
    <Property Name="Time" Type="Edm.Time" Nullable="false"/>
    <Property Name="Amount" Type="Edm.Decimal" Nullable="false"/>
    <Property Name="Count" Type="Edm.Int32" Nullable="false"/>
    <Property Name="Address" Type="ZORDER_SRV.Address" Nullable="false"/>
    <NavigationProperty Name="Items" Relationship="ZORDER_SRV.OrderItems" FromRole="O" ToRole="I"/>
   </EntityType>
   <EntityType Name="Item">
    <Key><PropertyRef Name="OrderId"/><PropertyRef Name="Pos"/></Key>
    <Property Name="OrderId" Type="Edm.String" Nullable="false"/>
    <Property Name="Pos" Type="Edm.Int16" Nullable="false"/>
    <NavigationProperty Name="Order" Relationship="ZORDER_SRV.OrderItems" FromRole="I" ToRole="O"/>
   </EntityType>
   <ComplexType Name="Address"><Property Name="City" Type="Edm.String"/></ComplexType>
   <Association Name="OrderItems">
    <End Type="ZORDER_SRV.Order" Multiplicity="1" Role="O"/>
    <End Type="ZORDER_SRV.Item" Multiplicity="*" Role="I"/>
   </Association>
   <EntityContainer Name="C">
    <EntitySet Name="Orders" EntityType="ZORDER_SRV.Order"/>
    <EntitySet Name="Items" EntityType="ZORDER_SRV.Item"/>
    <FunctionImport Name="Release" ReturnType="Collection(ZORDER_SRV.Order)" m:HttpMethod="POST">
     <Parameter Name="Id" Type="Edm.String" Nullable="false"/>
     <Parameter Name="Note" Type="Edm.String"/>
    </FunctionImport>
   </EntityContainer>
  </Schema>
 </edmx:DataServices>
</edmx:Edmx>`;

const V4 = `<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx"><edmx:DataServices>
 <Schema Namespace="com.shop" Alias="SELF">
  <EnumType Name="Status"><Member Name="Open"/><Member Name="Closed"/></EnumType>
  <EntityType Name="Date">
   <Key><PropertyRef Name="ID"/></Key>
   <Property Name="ID" Type="Edm.Guid" Nullable="false"/>
   <Property Name="day" Type="Edm.Date"><Annotation Term="Common.Label" String="Day"/></Property>
   <Property Name="tags" Type="Collection(Edm.String)" Nullable="false"/>
   <Property Name="status" Type="SELF.Status" Nullable="false"/>
   <NavigationProperty Name="next" Type="SELF.Date"/>
   <NavigationProperty Name="all" Type="Collection(com.shop.Date)"/>
  </EntityType>
  <Action Name="close"><Parameter Name="reason" Type="Edm.String" Nullable="false"/><ReturnType Type="Edm.Boolean"/></Action>
  <Action Name="bound" IsBound="true"><Parameter Name="it" Type="com.shop.Date"/></Action>
  <EntityContainer Name="C">
   <EntitySet Name="Dates" EntityType="com.shop.Date"/>
   <ActionImport Name="close" Action="com.shop.close"/>
  </EntityContainer>
 </Schema></edmx:DataServices></edmx:Edmx>`;

/** Errors of the TypeScript compiler for the generated types used by this code */
function compile(sTypes: string, sUsage: string) {
  // export {}: a module, so its variables do not collide with the globals of the DOM
  const mFiles: Record<string, string> = { 'types.d.ts': sTypes, 'usage.ts': `${sUsage}\nexport {};` };
  const oOptions: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2020, types: [] };
  const oHost = ts.createCompilerHost(oOptions);
  const getSourceFile = oHost.getSourceFile.bind(oHost);
  oHost.getSourceFile = (sFile, vTarget) =>
    sFile in mFiles ? ts.createSourceFile(sFile, mFiles[sFile], vTarget) : getSourceFile(sFile, vTarget);
  const oProgram = ts.createProgram(Object.keys(mFiles), oOptions, oHost);
  return ts.getPreEmitDiagnostics(oProgram).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

describe('OData V2 types', () => {
  const sTypes = generateTypes(parseMetadata(V2), { namespace: 'ZORDER_SRV' });

  it('are typed as the UI5 OData V2 model delivers the data', () => {
    const sUsage = `
      declare const order: ZORDER_SRV.EntitySets['/Orders'];
      const created: Date | null = order.Created;
      const ms: number = order.Time.ms;
      const amount: string = order.Amount;
      const count: number = order.Count;
      const city: string | null = order.Address.City;
      const pos: number | undefined = order.Items?.results[0].Pos;
      const back: string | undefined = order.Items?.results[0].Order?.Id;
      const key: ZORDER_SRV.ItemId = { OrderId: '1', Pos: 1 };
      const deep: ZORDER_SRV.EditableOrder = { Id: '1', Address: { City: 'x' }, Items: [{ Pos: 1 }] };
      const params: ZORDER_SRV.ReleaseParams = { Id: '1' };
      declare const released: ZORDER_SRV.FunctionImports['/Release']['return'];
      const first: ZORDER_SRV.Order = released.results[0];
    `;
    assert.deepEqual(compile(sTypes, sUsage), []);
  });

  it('reject wrong uses', () => {
    assert.equal(compile(sTypes, `const o: ZORDER_SRV.EditableOrder = { Amount: 1 };`).length, 1);
    assert.equal(compile(sTypes, `const p: ZORDER_SRV.ReleaseParams = {};`).length, 1);
  });

  it('have the SAP labels as comments', () => {
    assert.match(sTypes, /Sales order/);
    assert.match(sTypes, /Created \* \/ on/);
  });
});

describe('OData V4 types', () => {
  const oModel = parseMetadata(V4);
  const sTypes = generateTypes(oModel, { namespace: 'com.shop' });

  it('are typed as the UI5 OData V4 model delivers the data', () => {
    const sUsage = `
      declare const it: com_shop.EntitySets['/Dates'];
      const day: string | null = it.day;
      const tags: string[] = it.tags;
      const status: 'Open' | 'Closed' = it.status;
      const next: com_shop.Date | null | undefined = it.next;
      const all: com_shop.Date[] | undefined = it.all;
      const params: com_shop.closeParams = { reason: 'x' };
      const result: com_shop.FunctionImports['/close']['return'] = true;
    `;
    assert.deepEqual(compile(sTypes, sUsage), []);
  });

  it('do not include the bound actions', () => {
    assert.deepEqual(
      oModel.functionImports.map((f) => f.name),
      ['close']
    );
  });
});

describe('OData metadata', () => {
  it('fails with documents that are not metadata', () => {
    assert.throws(() => parseMetadata('<html><body>Logon</body></html>'), /Not an OData metadata document/);
  });

  it('describes the changes between two versions', () => {
    const oOld = parseMetadata(V2);
    const oNew = parseMetadata(
      V2.replace('Name="Count" Type="Edm.Int32"', 'Name="Count" Type="Edm.Int64"')
        .replace('Name="City"', 'Name="Town"')
        .replace('<EntitySet Name="Items" EntityType="ZORDER_SRV.Item"/>', '')
    );
    assert.deepEqual(diffModels(oOld, oNew), [
      '~ Entity Order.Count: Edm.Int32 -> Edm.Int64',
      '+ Complex type Address.Town',
      '- Complex type Address.City',
      '- Entity set Items',
    ]);
    assert.deepEqual(diffModels(oOld, parseMetadata(V2)), []);
  });

  it('toIdentifier returns valid names', () => {
    assert.deepEqual(['a-b.c', '1a', 'class'].map(toIdentifier), ['a_b_c', '_1a', 'class_']);
  });
});
