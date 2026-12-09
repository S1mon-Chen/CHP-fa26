package org.reins.se3353.se3353_15_geospatialindex.entity;

import org.springframework.data.annotation.Id;

public class Personprops {

    @Id
    private String id;

    private String firstName;
    private String lastName;

    private int[] properties;


    public Personprops(String id, String firstName, String lastName){
        this.id = id;
        this.firstName = firstName;
        this.lastName = lastName;
    }

    public String getFirstName() {
        return firstName;
    }

    public void setFirstName(String firstName) {
        this.firstName = firstName;
    }

    public String getLastName() {
        return lastName;
    }

    public void setLastName(String lastName) {
        this.lastName = lastName;
    }

    public int[] getProperties() {
        return properties;
    }

    public void setProperties(int[] properties) {
        this.properties = properties;
    }
}
